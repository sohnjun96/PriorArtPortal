'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ALL_OPERATION_MONTHS, caseHasWork, caseMethods, caseStatus, currentGroups, DEFAULT_OPERATION_MONTHS, listedOperationMonths, getReportScoreComparison, getStatistics, literatureDetailsFor, personnelOf, operationGroups, operationMonthsForScope, preferredOperationMonth, operationStageStatus, OPERATION_STAGES, OPERATION_STAGE_STATUS_LABELS, rankingIsCurrent, resultFor, validEvaluation,
  type EvaluationAction, type EvaluationCase, type EvaluationState,
  type InvestigationMethod, type OperationMonth, type OperationStage, type OperationStageStatus,
} from '@/app/lib/evaluation';
import { exportWorkbook } from '@/app/lib/export-workbook';
import { literatureLink } from '@/app/lib/literature-link';
import { applicationNumberLabel, normalizeApplicationNumber } from '@/app/lib/patent-number';
import type { Bureau } from '@/app/lib/bureaus';
import ReportPresenceToggle from '@/app/components/report-presence-toggle';
import AccessibleDialog from '@/app/components/accessible-dialog';
import AppIcon from '@/app/components/app-icon';
import NoticeManager from './notice-manager';
import OperationReportDetails from './operation-report-details';
import SearchPromptManager from './search-prompt-manager';
import AccountManager, { AccountEditor, GroupEditor, GroupDeleteDialog, examinerForm, filterAdminUsers } from './examiner-manager';
export { AccountEditor, GroupEditor, GroupDeleteDialog, examinerForm, filterAdminUsers };
import './admin.css';
import './operation-report.css';

export const ADMIN_NAV = [
  { id: 'overview', label: '운영 현황', icon: 'chart-square', description: '월별 진행을 확인하고 후속 업무를 찾습니다.' },
  { id: 'examiners', label: '심사관 관리', icon: 'users', description: '사용자 계정과 소속 그룹·AI 담당 배정을 관리합니다.' },
  { id: 'ai', label: 'AI 종류', icon: 'cpu', description: '비교에 사용할 AI 종류를 등록하고 관리합니다.' },
  { id: 'month', label: '월별 운영', icon: 'calendar', description: '운영월별 기한과 단계별 운영 상태를 설정합니다.' },
  { id: 'cases', label: '대상 출원 목록', icon: 'document-text', description: '대상 출원을 찾고 등록, 기본 정보 수정, 선정 취소를 처리합니다.' },
  { id: 'literature', label: 'AI 선행기술 문헌 목록', icon: 'clipboard-list', description: 'AI가 검색한 문헌과 심사관의 문헌별 평가를 조회합니다.' },
  { id: 'notices', label: '공지사항 관리', icon: 'notification', description: '메인 페이지에 표시할 공지사항을 마크다운으로 작성하고 관리합니다.' },
  { id: 'prompts', label: '표준 검색 프롬프트 관리', icon: 'document-text', description: 'AI 담당자에게 제공할 표준 검색 프롬프트를 작성하고 관리합니다.' },
] as const;
export type AdminSection = typeof ADMIN_NAV[number]['id'];
type Save = (action: EvaluationAction, message?: string) => Promise<boolean>;
export type AdminProps = {
  state: EvaluationState; month?: OperationMonth; allMonths?: boolean; bureau?: Bureau; busy: boolean;
  save: Save; dirty: (value: boolean) => void; hasUnsaved: boolean;
  section: AdminSection; onNavigate: (section: AdminSection) => void;
  selectMonth: (id: string) => void; notify: (message: string) => void;
  saveFeedback?: React.ReactNode;
};
type FormProps = Pick<AdminProps, 'state' | 'month' | 'bureau' | 'busy' | 'save' | 'dirty' | 'hasUnsaved' | 'onNavigate' | 'saveFeedback'>;
type MonthFormProps = FormProps & { month: OperationMonth };
const percent = (value: number | null) => value === null ? '—' : `${(value * 100).toFixed(1)}%`;
const monthLabel = (id: string) => `${id.slice(0, 4)}년 ${Number(id.slice(5))}월`;
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
const queryValue = (value: string) => value.trim().toLocaleLowerCase();

export function readAdminSection(raw: string | null, bureau?: Bureau, legacyView?: string): AdminSection {
  try {
    const value = raw ? JSON.parse(raw) as { adminSection?: unknown } : null;
    if (value?.adminSection === 'accounts' || value?.adminSection === 'groups') return 'examiners';
    if (ADMIN_NAV.some((entry) => entry.id === value?.adminSection)) return value!.adminSection as AdminSection;
  } catch { /* Invalid optional session data falls back to the entry page. */ }
  if (legacyView === 'stats') return 'overview';
  return bureau ? 'examiners' : 'overview';
}

function Button({ children, primary = false, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return <button type="button" {...props} className={`krds-btn medium ev-button ${primary ? 'primary' : ''} ${props.className || ''}`}>{children}</button>;
}
function Pill({ children, tone = '' }: { children: React.ReactNode; tone?: string }) { return <span className={`adm-pill ${tone}`}>{children}</span>; }
function Metric({ label, value, hint }: { label: string; value: string | number; hint?: string }) { return <div className="adm-metric"><span className="adm-metric-label">{label}</span><strong className="adm-metric-value">{value}</strong>{hint && <span className="adm-secondary">{hint}</span>}</div>; }
function Empty({ title, children, actions }: { title: string; children?: React.ReactNode; actions?: React.ReactNode }) { return <div className="adm-empty"><h3>{title}</h3>{children && <p>{children}</p>}{actions && <div className="adm-empty-actions">{actions}</div>}</div>; }
function EditorHeader({ title, children }: { title: string; children?: React.ReactNode }) { return <div className="adm-list-head"><div><h2>{title}</h2>{children && <p className="adm-secondary">{children}</p>}</div></div>; }
function confirmDiscard(changed: boolean) { return !changed || window.confirm('저장하지 않은 입력이 있습니다. 입력을 버리고 이동하시겠습니까?'); }

export default function AdminWorkspace(props: AdminProps) {
  const { month, allMonths, section, onNavigate } = props;
  return <div className="adm">
    {section === 'examiners' ? <AccountManager {...props} />
      : section === 'ai' ? <MethodManager {...props} />
      : section === 'month' ? <MonthManager {...props} />
      : section === 'notices' ? <NoticeManager {...props} />
      : section === 'prompts' ? <SearchPromptManager {...props} />
      : !month && !allMonths ? <Empty title="운영월을 등록하세요." actions={<Button onClick={() => onNavigate('month')}>월별 운영</Button>} />
      : section === 'overview' ? <Overview {...props} />
      : section === 'literature' ? <DocumentList {...props} />
      : <CaseManager {...props} initialStatus="all" />}
  </div>;
}

function MethodManager(props: FormProps) {
  const { state, busy, dirty, hasUnsaved } = props;
  const [editing, setEditing] = useState<string | null>(null);
  const ai = state.methods.filter((method) => method.kind === 'ai' && !method.deletedAt);
  const assignments = personnelOf(state).assignments;
  const selected = ai.find((method) => method.id === editing);
  function open(id: string) { if (!busy && confirmDiscard(hasUnsaved)) { dirty(false); setEditing(id); } }
  return <>
    <section className="adm-ai-catalog" aria-labelledby="adm-ai-catalog-title">
      <div className="adm-ai-catalog-head"><h2 id="adm-ai-catalog-title">등록된 AI 종류</h2><Button primary disabled={busy} aria-haspopup="dialog" onClick={() => open('new')}>AI 종류 추가</Button></div>
      {ai.length ? <div className="adm-ai-grid">{ai.map((method) => <button type="button" key={method.id} className={'adm-ai-card ' + (method.active ? '' : 'is-inactive')} disabled={busy} aria-haspopup="dialog" aria-label={'AI 종류 ' + method.name + ' 수정'} aria-describedby={'adm-ai-state-' + method.id + ' adm-ai-assignment-' + method.id} onClick={() => open(method.id)}>
        <span className="adm-ai-card-top"><strong className="adm-ai-name">{method.name}</strong><span id={'adm-ai-state-' + method.id}><Pill tone={method.active ? 'is-active' : 'is-inactive'}>{method.active ? '활성' : '비활성'}</Pill></span></span>
        <span className="adm-secondary" id={'adm-ai-assignment-' + method.id}>담당 배정 {new Set(assignments.filter((entry) => entry.methodId === method.id).map((entry) => entry.groupId)).size}개 그룹 · 담당자 {new Set(assignments.filter((entry) => entry.methodId === method.id).map((entry) => entry.userId)).size}명</span>
        <span className="adm-ai-edit">수정하기 <AppIcon name="arrow-right" /></span>
      </button>)}</div> : <Empty title="등록된 AI 종류가 없습니다.">AI 종류 추가를 눌러 ChatGPT·클로드 같은 AI 도구를 등록하세요.</Empty>}
    </section>
    {(editing === 'new' || selected) && <MethodEditor key={editing} method={selected} busy={busy} dirty={dirty} save={props.save} saveFeedback={props.saveFeedback} onClose={() => { dirty(false); setEditing(null); }} />}
  </>;
}

export function MethodEditor({ method, busy, dirty, save, onClose, saveFeedback }: {
  method?: InvestigationMethod; busy: boolean; dirty: (value: boolean) => void; save: Save; onClose: () => void; saveFeedback?: React.ReactNode;
}) {
  const original = useMemo(() => method || { name: '', kind: 'ai' as const, active: true }, [method]);
  const [form, setForm] = useState(original);
  const [submitFailed, setSubmitFailed] = useState(false);
  const feedback = useRef<HTMLDivElement>(null);
  const changed = !same(form, original);
  useEffect(() => dirty(changed), [changed, dirty]);
  useEffect(() => { if (submitFailed && !busy) feedback.current?.focus(); }, [submitFailed, busy]);
  function update(patch: Partial<Pick<InvestigationMethod, 'name' | 'active'>>) { setForm((previous) => ({ ...previous, ...patch })); dirty(true); }
  function requestClose() { if (!busy && confirmDiscard(changed)) onClose(); }
  async function requestDelete() {
    if (!method || method.kind !== 'ai' || busy) return;
    if (!window.confirm(`${method.name} AI 종류를 삭제하시겠습니까?\nAI 종류 목록과 새 운영월·신규 담당 배정에서 제외됩니다. 기존 확정 출원의 비교 설정과 검색 결과·평가는 보존됩니다.${changed ? '\n저장하지 않은 수정 내용은 버립니다.' : ''}`)) return;
    setSubmitFailed(false);
    if (await save({ type: 'deleteMethod', methodId: method.id }, `${method.name} AI 종류를 삭제했습니다.`)) { dirty(false); onClose(); }
    else setSubmitFailed(true);
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !form.name.trim()) return;
    setSubmitFailed(false);
    if (await save({ type: 'saveMethod', method: form }, method ? form.name + ' AI 종류를 저장했습니다.' : form.name + ' AI 종류를 추가했습니다. 심사관 관리에서 담당 AI를 배정해 주세요.')) {
      dirty(false); onClose();
    } else setSubmitFailed(true);
  }
  return <AccessibleDialog labelledBy="adm-method-dialog-title" className="adm-form-modal adm-ai-modal" onClose={requestClose}>
    <header>
      <div><h2 id="adm-method-dialog-title">{method ? method.name + ' 수정' : 'AI 종류 추가'}</h2></div>
      <Button disabled={busy} aria-label="AI 종류 편집 닫기" onClick={requestClose}>닫기</Button>
    </header>
    <form className="adm-modal-form" onSubmit={submit} aria-busy={busy}>
      <div className="adm-editor-body adm-modal-fields">
        {submitFailed && <div ref={feedback} className="adm-modal-feedback" tabIndex={-1}>{saveFeedback || <div className="ev-alert" role="alert"><p>저장하지 못했습니다. 입력한 내용은 유지되어 있습니다. 잠시 후 다시 시도해 주세요.</p></div>}</div>}
        <label className="adm-field">AI 종류 이름 <span className="adm-required">필수</span><input className="krds-input" data-dialog-autofocus required disabled={busy} maxLength={200} placeholder="예: ChatGPT, 클로드" value={form.name} onChange={(event) => update({ name: event.target.value })} /></label>
        <label className="adm-field">활성 상태<select className="krds-form-select" disabled={busy} value={form.active ? 'active' : 'inactive'} onChange={(event) => update({ active: event.target.value === 'active' })}><option value="active">활성</option><option value="inactive">비활성</option></select></label>
        {!form.active && <p className="adm-secondary">비활성화해도 이미 공개된 검색 결과와 평가는 유지됩니다.</p>}
      </div>
      <footer className="adm-actions adm-modal-actions">{method?.kind === 'ai' && <Button className="danger" style={{ marginRight: 'auto' }} disabled={busy} onClick={requestDelete}>AI 종류 삭제</Button>}{changed && <span className="adm-dirty is-dirty" role="status">미저장 변경 있음</span>}<Button disabled={busy} onClick={requestClose}>취소</Button><button type="submit" className="krds-btn medium ev-button primary" disabled={busy || !form.name.trim() || (Boolean(method) && !changed)}>{busy ? '저장 중…' : method ? '변경 저장' : 'AI 종류 추가'}</button></footer>
    </form>
  </AccessibleDialog>;
}

export function MonthManager(props: AdminProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const saving = useRef(false);
  const months = listedOperationMonths(props.state.months).sort((left, right) => {
    const leftOrder = (DEFAULT_OPERATION_MONTHS as readonly string[]).indexOf(left.id);
    const rightOrder = (DEFAULT_OPERATION_MONTHS as readonly string[]).indexOf(right.id);
    return (leftOrder < 0 ? DEFAULT_OPERATION_MONTHS.length : leftOrder) - (rightOrder < 0 ? DEFAULT_OPERATION_MONTHS.length : rightOrder) || left.id.localeCompare(right.id);
  });
  const editing = months.find(month => month.id === editingId);
  async function changeStatus(month: OperationMonth, stage: OperationStage, status: OperationStageStatus) {
    if (props.busy || props.hasUnsaved || saving.current || status === (month.closed ? 'closed' : operationStageStatus(month, stage))) return;
    saving.current = true;
    try { await props.save({ type: 'setMonthStage', monthId: month.id, stage, status }, monthLabel(month.id) + ' ' + OPERATION_STAGES.find(entry => entry.id === stage)!.label + ' 상태를 변경했습니다: ' + OPERATION_STAGE_STATUS_LABELS[status] + '.'); }
    finally { saving.current = false; }
  }
  return <>
    <section className="adm-list adm-operation-months"><div className="adm-table-wrap"><table className="adm-table adm-operation-table"><caption className="sr-only">운영월별 단계 운영 상태</caption>
      <thead><tr><th scope="col">운영월</th>{OPERATION_STAGES.map(stage => <th scope="col" key={stage.id}>{stage.id === 'evaluation' ? '평가 단계' : stage.label}</th>)}</tr></thead>
      <tbody>{months.map(month => <tr key={month.id}><th scope="row"><button type="button" className="adm-month-link" aria-haspopup="dialog" aria-label={monthLabel(month.id) + ' 기한 설정'} disabled={props.busy || props.hasUnsaved} onClick={() => setEditingId(month.id)}>{monthLabel(month.id)}</button></th>{OPERATION_STAGES.map(stage => <td key={stage.id}><select className="krds-form-select" aria-label={monthLabel(month.id) + ' ' + stage.label + ' 상태'} data-status={month.closed ? 'closed' : operationStageStatus(month, stage.id)} value={month.closed ? 'closed' : operationStageStatus(month, stage.id)} disabled={props.busy || props.hasUnsaved} onChange={event => changeStatus(month, stage.id, event.target.value as OperationStageStatus)}>{Object.entries(OPERATION_STAGE_STATUS_LABELS).map(([status,label]) => <option key={status} value={status}>{label}</option>)}</select></td>)}</tr>)}</tbody>
    </table></div></section>
    {editing && <MonthlyForm {...props} month={editing} onClose={() => { if (!props.busy) setEditingId(null); }} />}
  </>;
}

type OperatingSettings = Pick<OperationMonth, 'selectionDeadline' | 'resultDeadline' | 'evaluationDeadline'>;
export function operatingSettings(month: OperationMonth): OperatingSettings {
  return { selectionDeadline: month.selectionDeadline, resultDeadline: month.resultDeadline, evaluationDeadline: month.evaluationDeadline };
}
export function mergeOperatingMonth(month: OperationMonth, settings: OperatingSettings): OperationMonth {
  const merged = { ...month, ...operatingSettings({ ...month, ...settings }) };
  delete merged.caseLimit;
  return merged;
}

export function MonthlyForm({ month, busy, save, hasUnsaved, onClose, saveFeedback }: MonthFormProps & { onClose?: () => void }) {
  const [form, setForm] = useState<OperatingSettings>(() => operatingSettings(month));
  const [failed, setFailed] = useState(false);
  const saving = useRef(false);
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => setForm(operatingSettings(month)), [month]);
  useEffect(() => { if (failed && !busy) feedback.current?.focus(); }, [failed, busy]);
  const disabled = busy || hasUnsaved;
  function close() { if (!busy && !saving.current) onClose?.(); }
  async function update(deadline: keyof OperatingSettings, value: string) {
    if (disabled || saving.current || value === form[deadline]) return;
    saving.current = true; setFailed(false);
    const settings = { ...operatingSettings(month), [deadline]: value };
    setForm(settings);
    try {
      if (!await save({ type: 'saveMonth', month: mergeOperatingMonth(month, settings) }, monthLabel(month.id) + ' 운영 기한을 저장했습니다.')) { setForm(operatingSettings(month)); setFailed(true); }
    } finally { saving.current = false; }
  }
  return <AccessibleDialog labelledBy="adm-month-deadlines-title" className="adm-form-modal adm-deadline-modal" onClose={close}>
    <header><div><h2 id="adm-month-deadlines-title">{monthLabel(month.id)} 기한 설정</h2><p>날짜를 변경하면 바로 저장됩니다.</p></div><Button disabled={busy} onClick={close} aria-label="운영월 기한 설정 닫기">닫기</Button></header>
    <div className="adm-editor-body adm-modal-fields" aria-busy={busy}>
      {failed && <div ref={feedback} tabIndex={-1}>{saveFeedback || <div className="ev-alert" role="alert">기한을 저장하지 못했습니다. 기존 날짜를 표시합니다. 다시 선택해 주세요.</div>}</div>}
      <div className="adm-deadline-grid">{OPERATION_STAGES.map((stage, index) => <label className="adm-field" key={stage.id}>{stage.label}<input className="krds-input" type="date" aria-label={stage.label + ' 예정 기한'} disabled={disabled} value={form[stage.deadline]} onChange={event => update(stage.deadline, event.target.value)} /><span className="adm-secondary">기본: {['첫째', '둘째', '셋째'][index]} 금요일</span></label>)}</div>
    </div>
  </AccessibleDialog>;
}

export function filterTargetCases(state: EvaluationState, monthId: string, options: { query?: string; status?: string; examinerId?: string; groupId?: string } = {}) {
  const search = queryValue(options.query || '');
  const monthIds = new Set(operationMonthsForScope(state, monthId).map(month => month.id));
  return state.cases.filter((item) => {
    if (!monthIds.has(item.monthId) || options.examinerId && item.examinerId !== options.examinerId || options.groupId && item.groupId !== options.groupId) return false;
    if (search && !`${item.applicationNumber} ${item.applicationNumber.replace(/\D/g, '')} ${item.examinerName} ${item.division} ${item.cpc}`.toLocaleLowerCase().includes(search)) return false;
    const status = options.status || 'all'; if (status === 'all') return true;
    if (['confirmed', 'draft', 'cancelled'].includes(status)) return item.status === status;
    if (item.status !== 'confirmed') return false;
    const progress = caseStatus(state, item);
    return status === 'inputPending' ? !progress.inputComplete : status === 'recheck' ? progress.stale : status === 'complete' ? progress.complete : status === 'inProgress' ? progress.evaluationStatus === '평가 중' : status === 'unevaluated' ? progress.evaluationStatus === '미평가' : true;
  });
}
const caseFilters = [['all', '전체 상태'], ['confirmed', '선정 확정'], ['draft', '선정 초안'], ['cancelled', '선정 취소'], ['inputPending', 'AI 입력 대기'], ['recheck', '재확인 필요'], ['unevaluated', '미평가'], ['inProgress', '평가 중'], ['complete', '평가 완료']];
const rankDescriptions = { excluded: '평가 제외', unranked: '순위 외', incomparable: '비교 불가' };

export function CaseEvaluationDetails({ state, item, basicInfoAction }: { state: EvaluationState; item: EvaluationCase; basicInfoAction?: React.ReactNode }) {
  const methods = caseMethods(state, item);
  const ai = methods.filter(method => method.kind === 'ai');
  const identity = (number: string) => number.replace(/[\s\-.,]/g, '').toUpperCase();
  const rows = ai.flatMap(method => {
    const result = resultFor(state, item.id, method.id);
    const evaluation = validEvaluation(state, item.id, method.id);
    return literatureDetailsFor(result).map(document => {
      const saved = evaluation?.documents.find(entry => identity(entry.number) === identity(document.number));
      const kind = document.kind === 'patent' || document.kind === 'legacy' && literatureLink(document.number).kind === 'patent' ? '특허' : document.kind === 'non-patent' || document.kind === 'legacy' && literatureLink(document.number).kind === 'paper' ? '비특허' : '미확인';
      return { methodId: method.id, methodName: method.name, number: document.number, name: document.kind === 'non-patent' ? document.title || document.number : document.number, kind, score: saved?.score ?? null, cited: saved?.cited ?? null, note: saved?.note?.trim() ?? '' };
    });
  });
  const ranking = state.rankings.find(entry => entry.caseId === item.id);
  const overallNote = ranking?.overallComment?.trim();
  const currentRanking = rankingIsCurrent(state, item, ranking) ? ranking : undefined;
  const hasRanks = ai.length > 0 && methods.some(method => currentRanking?.values[method.id] != null);
  const hasDocumentNotes = rows.some(row => row.note);
  const hasEvaluation = hasDocumentNotes || rows.some(row => row.score !== null || row.cited !== null);
  const emptyMessage = ai.length ? 'AI 검색 평가 전' : 'AI 검색 입력 전';
  const status = caseStatus(state, item);
  const statusLabel = status.stale ? '재확인 필요' : !status.complete ? '평가 중' : '';
  return <>
    <section className="adm-case-section" aria-labelledby={`adm-case-basic-${item.id}`}>
      <div className="adm-case-section-heading">
        <h3 id={`adm-case-basic-${item.id}`}>기본 정보</h3>
        {basicInfoAction}
      </div>
      <dl className="adm-detail-list adm-case-basic">
        <div><dt>운영월</dt><dd>{monthLabel(item.monthId)}</dd></div>
        <div><dt>출원번호</dt><dd>{item.applicationNumber}</dd></div>
        <div><dt>담당 심사관</dt><dd>{item.examinerName} · {item.division}</dd></div>
        <div><dt>그룹</dt><dd>{item.groupName}</dd></div>
        <div><dt>CPC</dt><dd>{item.cpc || '—'}</dd></div>
        <div><dt>선행기술조사 보고서</dt><dd>{item.hasPriorArtReport === true ? '있음' : item.hasPriorArtReport === false ? '없음' : '미기록'}</dd></div>
        <div><dt>선정 상태</dt><dd>{item.status === 'confirmed' ? '선정 확정' : item.status === 'cancelled' ? '선정 취소' : '선정 초안'}</dd></div>
      </dl>
    </section>
    <section className="adm-case-section" aria-labelledby={`adm-case-ranks-${item.id}`}>
      <div className="adm-case-section-heading"><h3 id={`adm-case-ranks-${item.id}`}>조사 방식별 검색 품질 순위</h3>{statusLabel && (hasRanks || status.stale) && <Pill tone={status.stale ? 'is-warning' : ''}>{statusLabel}</Pill>}</div>
      {hasRanks ? <div className="adm-table-wrap adm-case-rankings"><table className="adm-table">
        <caption className="sr-only">{item.applicationNumber} 조사 방식별 검색 품질 순위</caption>
        <thead><tr><th scope="col">조사 방식</th><th scope="col">검색 품질 순위</th></tr></thead>
        <tbody>{methods.map(method => {
          const rank = currentRanking!.values[method.id];
          const label = rank == null ? 'AI 검색 평가 전' : typeof rank === 'number' ? `${rank}위` : rankDescriptions[rank];
          return <tr key={method.id}><th scope="row">{method.kind === 'baseline' ? '선행기술조사 보고서' : method.name}</th><td>{label}</td></tr>;
        })}</tbody>
      </table></div> : <p className="adm-case-empty">{emptyMessage}</p>}
    </section>
    <section className="adm-case-section" aria-labelledby={`adm-case-documents-${item.id}`}>
      <div className="adm-case-section-heading"><h3 id={`adm-case-documents-${item.id}`}>문헌 평가 결과</h3>{statusLabel && (hasEvaluation || status.stale) && <Pill tone={status.stale ? 'is-warning' : ''}>{statusLabel}</Pill>}</div>
      {hasDocumentNotes && <p className="adm-secondary">밑줄 친 문헌명을 선택하면 문헌별 메모가 펼쳐집니다.</p>}
      {hasEvaluation ? <div className="adm-table-wrap adm-case-results" role="region" aria-label="문헌 평가 결과 표" tabIndex={0}><table className="adm-table adm-case-documents">
        <caption className="sr-only">{item.applicationNumber} AI 검색 문헌 평가 결과</caption>
        <colgroup><col className="adm-case-ai-column" /><col className="adm-case-kind-column" /><col /><col className="adm-case-score-column" /><col className="adm-case-cited-column" /></colgroup>
        <thead><tr><th scope="col">AI 종류</th><th scope="col">특허 여부</th><th scope="col">인용문헌 명</th><th scope="col">문헌 점수</th><th scope="col">인용 여부</th></tr></thead>
        <tbody>{rows.map(row => <tr key={`${row.methodId}:${row.number}`}>
          <td>{row.methodName}</td><td>{row.kind}</td>
          <td className="adm-case-citation">{row.note ? <details>
            <summary>{row.name}</summary>
            <p className="adm-case-memo">{row.note}</p>
          </details> : row.name}</td>
          <td>{row.score ?? '—'}</td><td>{row.cited ?? '—'}</td>
        </tr>)}</tbody>
      </table></div> : <p className="adm-case-empty">{emptyMessage}</p>}
    </section>
    <section className="adm-case-section" aria-labelledby={`adm-case-memo-${item.id}`}>
      <h3 id={`adm-case-memo-${item.id}`}>출원 전체 메모</h3>
      {overallNote ? <p className="adm-case-memo">{overallNote}</p> : <p className="adm-secondary">저장된 출원 메모가 없습니다.</p>}
    </section>
  </>;
}

function CaseManager(props: AdminProps & { initialStatus: string }) {
  const { state, month, busy, hasUnsaved, dirty } = props;
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState(props.initialStatus);
  const [examinerId, setExaminerId] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [editingBasics, setEditingBasics] = useState(false);
  const scopeId = props.allMonths ? ALL_OPERATION_MONTHS : month!.id;
  const visible = filterTargetCases(state, scopeId, { query, status, examinerId });
  const all = filterTargetCases(state, scopeId);
  const selected = all.find(item => item.id === editing);
  const selectedMonth = state.months.find(entry => entry.id === selected?.monthId);
  const selectedLocked = !selectedMonth || selectedMonth.closed || Boolean(selectedMonth.archived);
  const canRegister = (month ? [month] : listedOperationMonths(state.months)).some(entry => !entry.closed && !entry.archived);
  const examinerIds = new Set([
    ...personnelOf(state).memberships.map(entry => entry.userId),
    ...all.map(item => item.examinerId),
  ]);

  function open(id: string) {
    if (!confirmDiscard(hasUnsaved)) return;
    dirty(false);
    setEditingBasics(false);
    setEditing(id);
  }

  function closeEdit() {
    dirty(false);
    setEditingBasics(false);
  }

  async function cancelSelection(item: EvaluationCase) {
    const confirmed = window.confirm(`${item.applicationNumber} 선정을 취소하시겠습니까? AI 담당 업무와 평가 집계에서 제외됩니다.`);
    if (confirmed && await props.save({ type: 'cancelCase', caseId: item.id }, `${item.applicationNumber} 선정을 취소했습니다.`)) setEditing(null);
  }

  const register = <Button primary disabled={busy || !canRegister} onClick={() => open('new')}>대상 출원 등록</Button>;
  return <>
    <div className="adm-toolbar">
      <div className="adm-search">
        <label className="sr-only" htmlFor="adm-case-search">출원번호, 담당자 또는 CPC 검색</label>
        <input id="adm-case-search" className="krds-input" value={query} placeholder="출원번호, 담당자 또는 CPC 검색" onChange={event => setQuery(event.target.value)} />
      </div>
      <select className="krds-form-select adm-filter" aria-label="대상 출원 상태 필터" value={status} onChange={event => setStatus(event.target.value)}>
        {caseFilters.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <select className="krds-form-select adm-filter" aria-label="대상 출원 담당 심사관 필터" value={examinerId} onChange={event => setExaminerId(event.target.value)}>
        <option value="">전체 담당 심사관</option>
        {state.users.filter(user => examinerIds.has(user.id)).map(user => <option key={user.id} value={user.id}>{user.division} - {user.name}</option>)}
      </select>
      {register}
    </div>
    <div className="adm-split adm-case-split">
      <section className="adm-list">
        <div className="adm-list-head"><h2>대상 출원 목록</h2><span className="adm-secondary">{visible.length} / {all.length}건</span></div>
        {visible.length ? visible.map(item => {
          const progress = item.status === 'confirmed' ? caseStatus(state, item) : null;
          return <button type="button" key={item.id} className={`adm-list-item ${editing === item.id ? 'is-selected' : ''}`} disabled={busy} aria-pressed={editing === item.id} onClick={() => open(item.id)}>
            <span className="adm-name">
              {item.applicationNumber}
              <Pill tone={item.status === 'cancelled' ? 'is-inactive' : progress?.complete ? 'is-active' : progress ? 'is-warning' : ''}>
                {item.status === 'draft' ? '선정 초안' : item.status === 'cancelled' ? '선정 취소' : progress?.evaluationStatus}
              </Pill>
            </span>
            <span className="adm-secondary">{props.allMonths && `${monthLabel(item.monthId)} · `}{item.examinerName} · {item.groupName} · {item.cpc || 'CPC 미입력'}</span>
            {progress && <span className="adm-meta">AI {progress.inputComplete ? '입력 완료' : '입력 대기'}</span>}
          </button>;
        }) : <Empty title="현재 조건에 해당하는 출원이 없습니다." actions={<Button onClick={() => { setQuery(''); setStatus('all'); setExaminerId(''); }}>검색 조건 초기화</Button>} />}
      </section>
      <section className="adm-editor" key={editing}>
        {editing === 'new' ? <CaseRegistration {...props} onClose={() => { dirty(false); setEditing(null); }} /> : selected ? <>
          <EditorHeader title="선택한 대상 출원">{selected.applicationNumber}</EditorHeader>
          <div className="adm-editor-body">
            <CaseEvaluationDetails state={state} item={selected} basicInfoAction={
              <Button aria-haspopup="dialog" disabled={busy || selectedLocked || selected.status === 'cancelled'} onClick={() => setEditingBasics(true)}>기본 정보 수정</Button>
            } />
            {selected.status === 'confirmed' && <div className="adm-actions">
              <Button className="danger" disabled={busy || selectedLocked} onClick={() => void cancelSelection(selected)}>선정 취소</Button>
            </div>}
            {selectedLocked && <p className="adm-secondary">마감한 운영월의 출원은 조회만 할 수 있습니다.</p>}
          </div>
        </> : <Empty title="확인할 출원을 선택하세요." actions={register}>선정 확정한 출원은 운영상 필요한 경우 관리자가 취소할 수 있습니다.</Empty>}
      </section>
    </div>
    {selected && editingBasics && <CaseBasicsEditor
      key={selected.id}
      {...props}
      item={selected}
      locked={selectedLocked || selected.status === 'cancelled'}
      onClose={closeEdit}
    />}
  </>;
}

function CaseBasicsEditor({ state, item, busy, locked, dirty, save, saveFeedback, onClose }: FormProps & {
  item: EvaluationCase;
  locked: boolean;
  onClose: () => void;
}) {
  const original = {
    applicationNumber: item.applicationNumber,
    examinerId: item.examinerId,
    cpc: item.cpc,
    hasPriorArtReport: item.hasPriorArtReport,
  };
  const [form, setForm] = useState(original);
  const [submitFailed, setSubmitFailed] = useState(false);
  const feedback = useRef<HTMLDivElement>(null);
  const changed = !same(form, original);
  const identityLocked = caseHasWork(state, item);
  const disabled = busy || locked;
  const numberChanged = form.applicationNumber !== item.applicationNumber;
  const validNumber = !numberChanged || Boolean(normalizeApplicationNumber(form.applicationNumber));
  const invalidNumber = Boolean(form.applicationNumber.trim()) && !validNumber;
  const memberships = new Map(personnelOf(state).memberships.map(entry => [entry.userId, entry.groupId]));
  const groups = currentGroups(state);
  const eligibleExaminers = state.users.filter(user =>
    user.id !== item.examinerId && user.active && user.roles.includes('examiner') &&
    groups.some(group => group.id === memberships.get(user.id))
  );
  const groupName = form.examinerId === item.examinerId
    ? item.groupName
    : groups.find(group => group.id === memberships.get(form.examinerId))?.name;
  const canSave = changed && !disabled && validNumber;

  useEffect(() => dirty(changed), [changed, dirty]);
  useEffect(() => { if (submitFailed && !busy) feedback.current?.focus(); }, [submitFailed, busy]);

  function update(patch: Partial<typeof form>) {
    setForm(previous => ({ ...previous, ...patch }));
  }

  function requestClose() {
    if (!busy && confirmDiscard(changed)) onClose();
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSave) return;
    setSubmitFailed(false);
    const applicationNumber = numberChanged ? applicationNumberLabel(form.applicationNumber) : item.applicationNumber;
    const saved = await save({
      type: 'adminUpdateCase',
      caseId: item.id,
      examinerId: form.examinerId,
      row: { applicationNumber, cpc: form.cpc, hasPriorArtReport: form.hasPriorArtReport },
    }, `${applicationNumber} 출원의 기본 정보를 저장했습니다.`);
    if (saved) onClose();
    else setSubmitFailed(true);
  }

  return <AccessibleDialog labelledBy="adm-case-edit-title" className="adm-form-modal" onClose={requestClose}>
    <header>
      <div>
        <h2 id="adm-case-edit-title">기본 정보 수정</h2>
        <p>{monthLabel(item.monthId)} · {item.applicationNumber}</p>
      </div>
      <Button disabled={busy} aria-label="기본 정보 수정 닫기" onClick={requestClose}>닫기</Button>
    </header>
    <form className="adm-modal-form" onSubmit={submit} aria-busy={busy}>
      <div className="adm-editor-body adm-modal-fields">
        {submitFailed && <div ref={feedback} className="adm-modal-feedback" tabIndex={-1}>{saveFeedback || <div className="ev-alert" role="alert"><p>저장하지 못했습니다. 다시 시도해 주세요.</p></div>}</div>}
        {identityLocked && <p id="adm-case-identity-lock" className="adm-secondary">AI 검색 자료나 평가가 저장된 출원은 CPC와 선행기술조사 보고서 유무를 수정할 수 있습니다.</p>}
        <div className="adm-form-grid">
          <label className="adm-field">출원번호 <span className="adm-required">필수</span>
            <input className="krds-input" data-dialog-autofocus={!identityLocked ? '' : undefined} required maxLength={40} disabled={disabled}
              readOnly={identityLocked} aria-invalid={invalidNumber || undefined}
              aria-describedby={identityLocked ? 'adm-case-identity-lock' : 'adm-case-number-help'}
              value={form.applicationNumber} onChange={event => update({ applicationNumber: event.target.value })} />
            {!identityLocked && <small id="adm-case-number-help">{invalidNumber ? '특허·실용신안 출원번호 13자리를 입력해 주세요.' : '예: 10-2024-0000000'}</small>}
          </label>
          <label className="adm-field">CPC <small>선택</small>
            <input className="krds-input" data-dialog-autofocus={identityLocked ? '' : undefined} maxLength={100} disabled={disabled}
              value={form.cpc} onChange={event => update({ cpc: event.target.value })} />
          </label>
          <label className="adm-field">담당 심사관
            <select className="krds-form-select" required disabled={disabled || identityLocked}
              value={form.examinerId} onChange={event => update({ examinerId: event.target.value })}>
              <option value={item.examinerId}>{item.division} - {item.examinerName}</option>
              {eligibleExaminers.map(user => <option key={user.id} value={user.id}>{user.division} - {user.name}</option>)}
            </select>
            {groupName && <small>소속 그룹 {groupName}</small>}
          </label>
          <fieldset className="adm-field adm-fieldset">
            <legend>선행기술조사 보고서</legend>
            <ReportPresenceToggle value={form.hasPriorArtReport} disabled={disabled} onChange={value => update({ hasPriorArtReport: value })} />
            {form.hasPriorArtReport === undefined && <small>현재 미기록</small>}
          </fieldset>
        </div>
      </div>
      <footer className="adm-actions adm-modal-actions">
        {changed && <span className="adm-dirty is-dirty" role="status">미저장 변경 있음</span>}
        <Button disabled={busy} onClick={requestClose}>취소</Button>
        <button type="submit" className="krds-btn medium ev-button primary" disabled={!canSave}>{busy ? '저장 중…' : '변경 저장'}</button>
      </footer>
    </form>
  </AccessibleDialog>;
}


function CaseRegistration({ state, month: selectedMonth, busy, dirty, save, onClose, onNavigate }: FormProps & { onClose: () => void }) {
  const [examinerId, setExaminerId] = useState(''); const [number, setNumber] = useState(''); const [cpc, setCpc] = useState(''); const [query, setQuery] = useState(''); const [hasPriorArtReport, setHasPriorArtReport] = useState(false); const changed = Boolean(examinerId || number || cpc || hasPriorArtReport); useEffect(() => dirty(changed), [changed, dirty]);
  const [registrationMonthId, setRegistrationMonthId] = useState(() => selectedMonth?.id || preferredOperationMonth(listedOperationMonths(state.months).filter(month => !month.closed)));
  const month = selectedMonth || listedOperationMonths(state.months).find(month => month.id === registrationMonthId);
  const eligibleExaminers = state.users.filter((user) => user.active && user.roles.includes('examiner') && personnelOf(state).memberships.some((entry) => entry.userId === user.id));
  const candidates = eligibleExaminers.filter((user) => user.id === examinerId || `${user.name} ${user.division}`.toLocaleLowerCase().includes(queryValue(query)));
  if (!month) return <Empty title="등록할 운영월이 없습니다." actions={<Button onClick={() => onNavigate('month')}>월별 운영</Button>} />;
  return <><EditorHeader title="대상 출원 등록">그룹이 배정된 심사관에게 등록합니다.</EditorHeader><form className="adm-editor-body" onSubmit={async (event) => { event.preventDefault(); if (busy || month.closed || month.archived) return; if (await save({ type: 'adminAddCase', monthId: month.id, examinerId, row: { applicationNumber: number, cpc, hasPriorArtReport } }, `${number} 출원을 등록했습니다.`)) { dirty(false); onClose(); } }}>{!selectedMonth && <label className="adm-field">운영월<select className="krds-form-select" aria-label="등록 운영월" value={registrationMonthId} disabled={busy} onChange={event => setRegistrationMonthId(event.target.value)}>{listedOperationMonths(state.months).map(entry => <option key={entry.id} value={entry.id} disabled={entry.closed}>{monthLabel(entry.id)}</option>)}</select></label>}<label className="adm-field">담당 심사관 검색<input className="krds-input" placeholder="이름 또는 심사과" value={query} onChange={(event) => setQuery(event.target.value)} /></label><label className="adm-field">담당 심사관 <span className="adm-required">필수</span><select className="krds-form-select" required disabled={busy || month.closed} value={examinerId} onChange={(event) => setExaminerId(event.target.value)}><option value="">심사관 선택</option>{candidates.map((user) => <option key={user.id} value={user.id}>{user.division} - {user.name}</option>)}</select></label>{!eligibleExaminers.length && <Empty title="그룹이 배정된 심사관이 없습니다." actions={<Button onClick={() => onNavigate('examiners')}>심사관 관리</Button>} />}<label className="adm-field">출원번호 <span className="adm-required">필수</span><input className="krds-input" required disabled={busy || month.closed} value={number} placeholder="10-2024-0000000" onChange={(event) => setNumber(event.target.value)} /></label><label className="adm-field">CPC · 선택<input className="krds-input" disabled={busy || month.closed} value={cpc} onChange={(event) => setCpc(event.target.value)} /></label><div className="adm-field"><span>선행기술조사 보고서</span><ReportPresenceToggle value={hasPriorArtReport} disabled={busy || month.closed} onChange={setHasPriorArtReport} /></div><div className="adm-actions"><Button disabled={busy} onClick={() => { if (confirmDiscard(changed)) onClose(); }}>취소</Button><button type="submit" className="krds-btn medium ev-button primary" disabled={busy || month.closed || !examinerId || !number.trim()}>출원 등록</button></div></form></>;
}

export function overviewMethodStatistics(state: EvaluationState, statistics: ReturnType<typeof getStatistics>) {
  const researched = new Set([...statistics.rows.map(row => row.baseMethodId), ...state.results.filter(result => result.publishedVersion > 0 && result.publishedDocuments.length > 0).map(result => result.methodId)]);
  const summaries = new Map(statistics.methods.map(method => [method.id, method]));
  return state.methods.filter(method => method.kind === 'ai' && (method.active && !method.deletedAt || researched.has(method.id))).map(method => summaries.get(method.id) ?? {
    id: method.id, name: method.name, kind: method.kind, target: 0, completed: 0, pending: 0, documents: 0, averageScore: null, citationRate: null,
    utilizationRate: statistics.summary.complete ? 0 : null, firstPlace: 0,
  });
}

export function accountAssignmentLabels(state: EvaluationState, userId: string) {
  const personnel = personnelOf(state);
  const membership = personnel.memberships.find(entry => entry.userId === userId);
  const group = state.groups.find(entry => entry.id === membership?.groupId && !entry.deletedAt);
  const methodIds = [...new Set(personnel.assignments.filter(entry => entry.userId === userId).map(entry => entry.methodId))];
  return { groupName: group?.name || '그룹 미배정', aiNames: methodIds.map(id => state.methods.find(method => method.id === id)?.name || '미등록 AI').join(', ') || '—' };
}

function useFilteredStatistics(state: EvaluationState, scopeId: string, label: string) {
  const [groupId, setGroupId] = useState('');
  const [examinerId, setExaminerId] = useState('');
  const stats = useMemo(() => getStatistics(state, scopeId, groupId, examinerId), [state, scopeId, groupId, examinerId]);
  const monthIds = new Set(operationMonthsForScope(state, scopeId).map(month => month.id));
  const examinerIds = new Set(personnelOf(state).memberships.filter(entry => !groupId || entry.groupId === groupId).map(entry => entry.userId));
  for (const item of state.cases) {
    if (item.status === 'confirmed' && monthIds.has(item.monthId) && (!groupId || item.groupId === groupId)) examinerIds.add(item.examinerId);
  }
  const filters = <>
    <select className="krds-form-select adm-filter" aria-label={label + ' 그룹 필터'} value={groupId} onChange={event => { setGroupId(event.target.value); setExaminerId(''); }}>
      <option value="">전체 그룹</option>
      {operationGroups(state, scopeId).map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
    </select>
    <select className="krds-form-select adm-filter" aria-label={label + ' 담당 심사관 필터'} value={examinerId} onChange={event => setExaminerId(event.target.value)}>
      <option value="">전체 담당 심사관</option>
      {state.users.filter(user => examinerIds.has(user.id)).map(user => <option key={user.id} value={user.id}>{user.division} - {user.name}</option>)}
    </select>
  </>;
  return { stats, filters, groupId, examinerId };
}

function DocumentList({ state, month, allMonths }: AdminProps) {
  const scopeId = allMonths ? ALL_OPERATION_MONTHS : month!.id;
  const { stats, filters } = useFilteredStatistics(state, scopeId, 'AI 선행기술 문헌 목록');
  return <>
    <div className="adm-toolbar">{filters}</div>
    <div className="adm-list"><div className="adm-table-wrap adm-literature-scroll" role="region" aria-label="AI 선행기술 문헌 목록 표" tabIndex={0}>
      <table className="adm-table adm-literature-table">
        <caption className="sr-only">AI 문헌별 최신 결과에 대한 평가</caption>
        <colgroup>
          {allMonths && <col className="adm-literature-month" />}
          <col className="adm-literature-application" /><col className="adm-literature-person" /><col className="adm-literature-person" />
          <col className="adm-literature-method" /><col /><col className="adm-literature-cited" />
          <col className="adm-literature-score" /><col className="adm-literature-status" />
        </colgroup>
        <thead><tr>
          {allMonths && <th scope="col">운영월</th>}
          <th scope="col">출원번호</th><th scope="col">담당 심사관</th><th scope="col">AI 담당자</th>
          <th scope="col">조사 방식</th><th scope="col">AI 검색 결과</th><th scope="col">인용여부</th>
          <th scope="col">점수</th><th scope="col">평가 상태</th>
        </tr></thead>
        <tbody>{stats.rows.map(row => <tr key={`${row.caseId}:${row.methodId}:${row.number}`}>
          {allMonths && <td>{monthLabel(row.monthId)}</td>}
          <td>{row.applicationNumber}</td><td>{row.examinerName}</td><td>{row.authorName}</td>
          <td>{row.methodName}</td><td className="adm-literature-reference">{row.number}</td><td>{row.cited ?? '—'}</td>
          <td>{row.score ?? '—'}</td><td>{row.status}</td>
        </tr>)}</tbody>
      </table>
      {!stats.rows.length && <Empty title="공개된 AI 문헌이 없습니다." />}
    </div></div>
  </>;
}

function CaseEvaluationSummary({ cases, allMonths }: { cases: ReturnType<typeof getStatistics>['cases']; allMonths?: boolean }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = cases.find(item => item.id === selectedId);
  return <>
    <div className="adm-table-wrap">
      <table className="adm-table adm-evaluation-summary">
        <caption className="sr-only">출원별 AI 문헌 평가</caption>
        <thead><tr><th scope="col">출원번호</th><th scope="col">담당심사관</th><th scope="col">인용여부</th><th scope="col">평균점수</th><th scope="col">평가상태</th></tr></thead>
        <tbody>{cases.map(item => <tr key={item.id}>
          <td>{item.applicationNumber}{allMonths && <small>{monthLabel(item.monthId)}</small>}</td>
          <td>{item.examinerName}</td>
          <td><button type="button" className="adm-text-link" aria-haspopup="dialog" aria-label={`${item.applicationNumber} 인용여부 ${item.citedCount}/${item.documentCount} 상세 보기`} onClick={() => setSelectedId(item.id)}>{item.citedCount}/{item.documentCount}</button></td>
          <td><button type="button" className="adm-text-link" aria-haspopup="dialog" aria-label={`${item.applicationNumber} 평균점수 ${item.averageScore?.toFixed(2) ?? '미입력'} 상세 보기`} onClick={() => setSelectedId(item.id)}>{item.averageScore?.toFixed(2) ?? '-'}</button></td>
          <td><span className={`adm-evaluation-status${item.complete ? ' is-complete' : ''}`}>{item.complete ? '평가완료' : '미평가'}</span></td>
        </tr>)}</tbody>
      </table>
      {!cases.length && <Empty title="선정 확정된 출원이 없습니다." />}
    </div>
    {selected && <AccessibleDialog labelledBy="adm-evaluation-comparison-title" className="adm-form-modal adm-evaluation-comparison" onClose={() => setSelectedId(null)}>
      <header>
        <div><h2 id="adm-evaluation-comparison-title">AI 문헌 평가 상세</h2><p>{selected.applicationNumber} · {selected.examinerName} · {monthLabel(selected.monthId)}</p></div>
        <Button onClick={() => setSelectedId(null)}>닫기</Button>
      </header>
      <div className="adm-editor-body adm-modal-fields">
        <div className="adm-table-wrap" role="region" aria-label="조사 방식별 비교표" tabIndex={0}>
          <table className="adm-table adm-comparison-table">
            <caption className="sr-only">{selected.applicationNumber} 조사 방식별 평가</caption>
            <thead><tr><th scope="col">구분</th>{selected.comparisons.map(method => <th key={method.id} scope="col">{method.name}</th>)}</tr></thead>
            <tbody>
              <tr><th scope="row">평균점수</th>{selected.comparisons.map(method => <td key={method.id}>{method.averageScore?.toFixed(2) ?? '-'}</td>)}</tr>
              <tr><th scope="row">인용여부</th>{selected.comparisons.map(method => <td key={method.id}>{method.kind === 'baseline' ? '-' : `${method.citedCount}/${method.documentCount}`}</td>)}</tr>
              <tr><th scope="row">순위</th>{selected.comparisons.map(method => <td key={method.id}>{typeof method.rank === 'string' ? rankDescriptions[method.rank] : method.rank ?? '-'}</td>)}</tr>
            </tbody>
          </table>
        </div>
        <p className="adm-secondary">인용여부는 인용한 문헌 수 / 공개된 AI 문헌 수입니다. 평균점수는 점수가 입력된 문헌만 계산합니다.</p>
      </div>
    </AccessibleDialog>}
  </>;
}

const reportScoreBands = [
  { key: 'higher', label: '동등 이상', range: '4~5점' },
  { key: 'equal', label: '동등', range: '3점' },
  { key: 'lower', label: '동등 이하', range: '0~2점' },
] as const;

function ReportScoreComparison({ comparison }: { comparison: ReturnType<typeof getReportScoreComparison> }) {
  function renderRow(row: typeof comparison.total, key: string) {
    return <tr key={key}>
      <th scope="row">{row.name}</th>
      {reportScoreBands.map(({ key: band }) => <td key={band}>
        <span>{row[band]}건</span>{' '}<small>({percent(row.scored ? row[band] / row.scored : null)})</small>
      </td>)}
      <td>{row.averageScore?.toFixed(2) ?? '—'}</td>
    </tr>;
  }
  return <section className="adm-list adm-summary-panel adm-score-panel">
    <EditorHeader title="조사보고서와 비교" />
    <div className="adm-table-wrap">
      <table className="adm-table adm-score-bands">
        <caption className="sr-only">조사보고서와 비교 · 점수 분포</caption>
        <colgroup><col className="adm-score-method-col" /><col span={reportScoreBands.length} /><col className="adm-score-average-col" /></colgroup>
        <thead><tr>
          <th scope="col">조사방식</th>
          {reportScoreBands.map(band => <th key={band.key} scope="col">{band.label}<span>{band.range}</span></th>)}
          <th scope="col">평균</th>
        </tr></thead>
        <tbody>{comparison.methods.map(method => renderRow(method, method.id))}</tbody>
        <tfoot>{renderRow(comparison.total, 'total')}</tfoot>
      </table>
    </div>
  </section>;
}

function Overview(props: AdminProps) {
  const { state, month, allMonths, busy, save, notify, onNavigate, bureau } = props;
  const scopeId = allMonths ? ALL_OPERATION_MONTHS : month!.id;
  const { stats, filters, groupId, examinerId } = useFilteredStatistics(state, scopeId, '운영 현황');
  const [detail, setDetail] = useState('accounts');
  const { summary } = stats;
  const accountRows = stats.accounts.map(account => ({ ...account, ...accountAssignmentLabels(state, account.id) }));
  const methodStats = overviewMethodStatistics(state, stats);
  const reportScores = getReportScoreComparison(stats.rows, methodStats);
  const inputMethods = stats.methods.filter(method => method.kind === 'ai');
  const answeredCitations = stats.rows.filter(row => row.cited !== null).length;
  const citedDocuments = stats.cases.reduce((sum, item) => sum + item.citedCount, 0);
  const baselineFirstPlaces = stats.methods.find(method => method.kind === 'baseline')?.firstPlace ?? 0;
  const totalFirstPlaces = methodStats.reduce((sum, method) => sum + method.firstPlace, baselineFirstPlaces);
  const publishedMethods = methodStats.filter(method => method.documents > 0);
  const selectedExaminer = state.users.find(user => user.id === examinerId);
  const reportScope = [
    bureau, allMonths ? '전체 운영월' : monthLabel(scopeId),
    groupId ? stats.groups.find(group => group.id === groupId)?.name ?? '선택한 그룹' : '전체 그룹',
    selectedExaminer ? [selectedExaminer.division, selectedExaminer.name].filter(Boolean).join(' ') : '전체 심사관',
    state.isDemo ? '가상 검증 자료' : '',
  ].filter(Boolean).join(' · ');
  const inputComplete = inputMethods.reduce((total, method) => total + method.completed, 0);
  const inputTarget = inputMethods.reduce((total, method) => total + method.target, 0);
  return <>
    <div className="adm-toolbar">
      {filters}
      <Button className="adm-report-print" onClick={() => window.print()}>보고서 출력</Button>
      <Button onClick={async () => { const result = await exportAdminStatistics(state, scopeId, groupId, examinerId, bureau); if (result) notify(result); }}>현재 범위 엑셀 저장</Button>
      {month && <Button primary={month.closed} disabled={busy} onClick={() => { if (window.confirm(month.closed ? `${monthLabel(month.id)} 운영을 재개방하시겠습니까? 각 단계의 운영 상태에 따라 입력과 평가를 진행할 수 있습니다.` : `${monthLabel(month.id)} 운영을 마감하시겠습니까? 선정·검색 결과·평가 입력이 중단됩니다.`)) void save({ type: 'setMonthClosed', monthId: month.id, closed: !month.closed }, month.closed ? `${monthLabel(month.id)} 운영을 재개방했습니다. 각 단계의 운영 상태는 그대로 유지됩니다.` : `${monthLabel(month.id)} 운영을 마감했습니다. 자료 조회와 다운로드는 계속할 수 있습니다.`); }}>{month.closed ? '운영 재개방' : '월 운영 마감'}</Button>}
    </div>
    <div className="adm-metrics">
      <Metric label="참여 심사관" value={`${summary.participants}명`} hint={`${allMonths ? '전체 기간 ' : ''}미선정 ${summary.unselected}명`} />
      <Metric label="선정 출원" value={`${summary.cases}건`} hint={`공개 문헌 ${summary.documents}건`} />
      <Metric label="AI 입력 완료 / AI 입력 대상" value={`${inputComplete}건 / ${inputTarget}건`} hint={`완료율 ${percent(inputTarget ? inputComplete / inputTarget : null)}`} />
      <Metric label="평가 완료" value={`${summary.complete}건`} hint={`완료율 ${percent(summary.evaluationRate)}`} />
    </div>
    <article className="adm-operation-report">
      <header className="adm-print-only adm-report-header">
        <h1>AI 선행기술 검색 운영 현황 보고서</h1>
        <p className="adm-report-scope">{reportScope}</p>
        <dl className="adm-report-metrics">
          <div><dt>참여 심사관 수</dt><dd>{summary.participants}명</dd></div>
          <div><dt>선정 출원 수</dt><dd>{summary.cases}건</dd></div>
          <div><dt>AI 종류</dt><dd>{publishedMethods.length ? publishedMethods.map(method => method.name).join(', ') : '공개된 검색 결과 없음'}</dd></div>
        </dl>
      </header>
      <div className="adm-overview-grid">
        <section className="adm-list adm-overview-groups">
          <EditorHeader title="그룹별 진행" />
          <div className="adm-table-wrap">
            <table className="adm-table">
              <caption className="sr-only">그룹별 운영 진행</caption>
              <thead><tr><th scope="col">그룹</th><th scope="col">대상건 선정</th><th scope="col">AI 검색 완료</th><th scope="col">평가 완료</th><th scope="col">완료율</th></tr></thead>
              <tbody>{stats.groups.map(group => <tr key={group.id}><td>{group.name}</td><td>{group.cases}</td><td>{group.inputComplete}</td><td>{group.complete}</td><td>{percent(group.completionRate)}</td></tr>)}</tbody>
              <tfoot><tr>
                <th scope="row">전체</th><td>{summary.cases}</td><td>{summary.inputComplete}</td>
                <td>{summary.complete}</td><td>{percent(summary.evaluationRate)}</td>
              </tr></tfoot>
            </table>
            {!stats.groups.length && <Empty title="등록된 그룹이 없습니다." actions={<Button onClick={() => onNavigate('examiners')}>그룹 등록</Button>} />}
          </div>
        </section>
        <section className="adm-list adm-summary-panel">
          <EditorHeader title="조사 방식별 평가" />
          <div className="adm-table-wrap">
            <table className="adm-table adm-method-table">
              <caption className="sr-only">조사 방식별 유효 평가 통계</caption>
              <thead><tr><th scope="col">조사 방식</th><th scope="col">문헌 수</th><th scope="col">인용률</th><th scope="col">활용률</th><th scope="col">1위 횟수</th></tr></thead>
              <tbody>
                {methodStats.map(method => <tr key={method.id}>
                  <td>{method.name}</td><td>{method.documents}</td><td>{percent(method.citationRate)}</td>
                  <td>{percent(method.utilizationRate)}</td><td>{method.firstPlace}</td>
                </tr>)}
                <tr><td>선행기술조사</td><td>-</td><td>-</td><td>-</td><td>{baselineFirstPlaces}</td></tr>
              </tbody>
              <tfoot><tr>
                <th scope="row">전체</th><td>{summary.documents}</td><td>{percent(answeredCitations ? citedDocuments / answeredCitations : null)}</td>
                <td>{percent(summary.utilizationRate)}</td><td>{totalFirstPlaces}</td>
              </tr></tfoot>
            </table>
          </div>
          <dl className="adm-print-only adm-report-definitions">
            <div><dt>인용률</dt><dd>AI 검색 인용문헌 수 대비 실제 인용문헌 수 <small>(인용여부를 입력한 문헌 기준)</small></dd></div>
            <div><dt>활용률</dt><dd>전체 출원건수 대비 AI 검색 인용문헌 1개 이상 활용 출원건수 <small>(AI 검색평가를 완료한 출원 기준)</small></dd></div>
          </dl>
        </section>
        <ReportScoreComparison comparison={reportScores} />
      </div>
      <section className="adm-print-only adm-report-case-section">
        <h2>심사관별 평가</h2>
        <OperationReportDetails statistics={stats} allMonths={allMonths} />
      </section>
    </article>
    <section className="adm-list">
      <div className="adm-list-head">
        <div><h2>진행 상세</h2>
          <p className="adm-secondary">{detail === 'accounts'
            ? `미평가 ${summary.unevaluated} · 평가 중 ${summary.inProgress} · 재확인 필요 ${summary.recheck}`
            : `평가완료 ${summary.complete}건 · 미평가 ${summary.cases - summary.complete}건`}</p>
        </div>
        <div className="adm-inline-tabs">
          {[['accounts', '계정별 진행'], ['documents', 'AI 문헌 평가']].map(([id, label]) =>
            <button type="button" key={id} aria-pressed={detail === id} className={detail === id ? 'is-selected' : ''} onClick={() => setDetail(id)}>{label}</button>)}
        </div>
      </div>
      {detail === 'accounts' ? <div className="adm-table-wrap">
        <table className="adm-table adm-account-progress-table">
          <caption className="sr-only">계정별 심사 및 AI 담당 업무 진행</caption>
          <thead><tr><th scope="col">심사과</th><th scope="col">이름</th><th scope="col">소속 그룹</th><th scope="col">담당 AI</th><th scope="col">대상 건 선정</th><th scope="col">AI 입력 대상</th><th scope="col">AI 입력 완료</th><th scope="col">평가 완료</th></tr></thead>
          <tbody>{accountRows.map(account => <tr key={account.id}>
            <td>{account.division}</td><td>{account.name}</td><td>{account.groupName}</td><td>{account.aiNames}</td>
            <td>{account.cases}</td><td>{account.aiTarget}</td><td>{account.aiCompleted}</td><td>{account.complete}</td>
          </tr>)}</tbody>
        </table>
      </div> : <CaseEvaluationSummary cases={stats.cases} allMonths={allMonths} />}
    </section>
  </>;
}

export async function exportAdminStatistics(state: EvaluationState, monthId: string, groupId = '', examinerId = '', bureau?: Bureau) {
  const stats = getStatistics(state, monthId, groupId, examinerId);
  const accountRows = stats.accounts.map(account => ({ ...account, ...accountAssignmentLabels(state, account.id) }));
  const methodStats = overviewMethodStatistics(state, stats);
  const allMonths = monthId === ALL_OPERATION_MONTHS;
  return exportWorkbook(`AI 선행기술 검색 포털_${bureau ? `${bureau}_` : ''}관리자통계_${allMonths ? '전체운영월' : monthId}.xlsx`, [
    { name: '그룹별 통계', rows: [['그룹', '참여 심사관', '선정 출원', 'AI 입력 완료', '평가 완료', '문헌 수', '평가 완료율'], ...stats.groups.map((row) => [row.name, row.participants, row.cases, row.inputComplete, row.complete, row.documents, percent(row.completionRate)])] },
    { name: '계정별 현황', rows: [['심사과', '이름', '소속 그룹', '담당 AI', '대상 건 선정', 'AI 입력 대상', 'AI 입력 완료', '평가 완료'], ...accountRows.map((row) => [row.division, row.name, row.groupName, row.aiNames, row.cases, row.aiTarget, row.aiCompleted, row.complete])] },
    {
      name: '출원별 현황',
      rows: [
        [...(allMonths ? ['운영월'] : []), '출원번호', 'CPC', '담당 심사관', '그룹', 'AI 입력 상태', '평가 상태', '선행기술조사 보고서', '1위', '2위', '3위'],
        ...stats.cases.map(row => [
          ...(allMonths ? [row.monthId] : []), row.applicationNumber, row.cpc, row.examinerName, row.groupName,
          row.inputComplete ? '입력 완료' : '대기 중', row.evaluationStatus,
          row.hasPriorArtReport === true ? '있음' : row.hasPriorArtReport === false ? '없음' : '미기록',
          ...[1, 2, 3].map(rank => row.comparisons.find(method => method.rank === rank)?.name ?? null),
        ]),
      ],
    },
    { name: '조사 방식별 통계', rows: [['조사 방식', '입력 대상', '입력 완료', '입력 대기', '문헌 수', '평균 점수', '인용률', '1위 횟수'], ...methodStats.map((row) => [row.name, row.target, row.completed, row.pending, row.documents, row.averageScore, percent(row.citationRate), row.firstPlace])] },
    { name: 'AI 검색 결과 평가', rows: [[...(allMonths ? ['운영월'] : []), '출원번호', '담당 심사관', 'AI 담당자', '조사 방식', 'AI 검색 결과', '인용여부', '점수', '평가 상태', '문헌 종류', 'URL', '보고서 (마크다운)'], ...stats.rows.map((row) => [...(allMonths ? [row.monthId] : []), row.applicationNumber, row.examinerName, row.authorName, row.methodName, row.number, row.cited, row.score, row.status, row.documentDetails.kind === 'patent' ? '특허' : row.documentDetails.kind === 'non-patent' ? '비특허문헌' : '기존 문헌', row.url, row.reportMarkdown])] },
    { name: '조회 기준', rows: [['항목', '값'], ['심사국', bureau || '기존 공용 업무'], ['운영월', allMonths ? operationMonthsForScope(state, monthId).map(month => monthLabel(month.id)).join(', ') : monthId], ['그룹', state.groups.find((group) => group.id === groupId)?.name || '전체 그룹'], ['담당 심사관', state.users.find((user) => user.id === examinerId)?.name || '전체 심사관'], ['집계 기준', '선정 확정·공개된 최신 AI 결과의 유효 평가. 초안·취소 출원 제외.'], ['가상 자료 여부', state.isDemo ? '가상 검증 자료' : '운영 자료']] },
  ]);
}
