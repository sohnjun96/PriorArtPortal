import { Fragment, useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import type { NoticeCases, NoticeReason } from '@/app/lib/portal/notice-stats';
import { RecordDialog } from './admin-dialog';
import { call, numberText, problem, useData, usePortal } from './common';
import { detailPages, Pager } from './pager';
import { bureauLabel, noticeCount, noticeLabels, performanceScope, type UsageRow } from './statistics-report';
import { NoticeEvidence } from './utilization';

export type UsageSelection = { row: UsageRow; reason: NoticeReason };
export type OpenUsage = (selection: UsageSelection) => void;
type NoticeCase = NoticeCases['items'][number];

const gradeFilters: Partial<Record<NoticeReason, NoticeReason[]>> = {
  started: ['started', 'full', 'partial', 'none', 'unresolved'],
  classified: ['classified', 'full', 'partial', 'none'],
  used: ['used', 'full', 'partial'],
};

export function UsageDialog({ row, reason, filter, inspect = false, close }: UsageSelection & {
  filter: string; inspect?: boolean; close: () => void;
}) {
  const [grade, setGrade] = useState(reason);
  const [basis, setBasis] = useState<NoticeReason>('full');
  const selected = grade === 'full' ? basis : grade;
  const count = (key: NoticeReason) => noticeCount(row.notice, key);
  const { params, caption } = performanceScope(row, filter);
  const grades = gradeFilters[reason];

  function choices(label: string, keys: NoticeReason[], current: NoticeReason, select: (next: NoticeReason) => void) {
    return <div className="pp-usage-filters" role="group" aria-label={label}>
      {keys.map((key, index) => <button key={key} type="button" aria-pressed={key === current}
        disabled={!count(key)} onClick={() => select(key)}>
        {index === 0 ? '전체' : noticeLabels[key]} <strong>{count(key).toLocaleString('ko-KR')}건</strong>
      </button>)}
    </div>;
  }

  return <RecordDialog size="report" close={close} title={<>
    {noticeLabels[reason]} 상세 <span className="pp-stat-total">{count(reason).toLocaleString('ko-KR')}건</span>
    <small>{caption}</small>
  </>}>
    <div className="pp-record-scroll pp-stat-dialog-body pp-usage-details">
      {grades && choices('활용 판정', grades, grade, next => { setGrade(next); setBasis('full'); })}
      {grade === 'full' && choices('전부활용 유형', count('basis')
        ? ['full', 'directGrant', 'noInventive', 'fullMatch', 'basis']
        : ['full', 'directGrant', 'noInventive', 'fullMatch'], basis, setBasis)}
      <NoticeCaseList key={selected} model={row.model} filter={params.toString()} reason={selected} total={count(selected)} inspect={inspect} />
    </div>
  </RecordDialog>;
}

function NoticeCaseList({ reason, model, total, filter, inspect }: {
  reason: NoticeReason; model?: string; total: number; filter: string; inspect: boolean;
}) {
  const { bureau, busy, run, refresh, revision } = usePortal();
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [checking, setChecking] = useState<string>();
  const [issue, setIssue] = useState('');
  const [expanded, setExpanded] = useState<number>();
  const list = useRef<HTMLDivElement>(null);
  const params = new URLSearchParams(filter);
  params.set('detail', 'notice-cases');
  params.set('reason', reason);
  params.set('page', String(page));
  if (model) params.set('noticeModel', model);
  const { data, error } = useData<NoticeCases>(bureau, '/stats/monthly?' + params, revision + retry);
  const selectedModel = model || params.get('model') || undefined;

  function checkBasis({ requestId, checked, demo, bureau: owner }: NoticeCase) {
    if (!requestId || !checked) return;
    run(async () => {
      setIssue('');
      setChecking(requestId);
      try {
        const path = (demo ? '/admin/deliveries' : '') + '/requests/' + encodeURIComponent(requestId) + '/utilization?mode=after&basis=1';
        await call(demo ? bureau : owner, path, 'POST', { checked });
        refresh();
      } finally { setChecking(undefined); }
    }, '첫 통지서의 진보성 여부를 통계에 반영했습니다. 기존 활용 등급은 유지했습니다.', setIssue);
  }

  function changePage(next: number) {
    setExpanded(undefined);
    setIssue('');
    setPage(next);
    list.current?.focus({ preventScroll: true });
    list.current?.scrollTo(0, 0);
  }

  function renderCase(item: NoticeCase, index: number) {
    const partial = item.category === 'partial';
    const check = inspect && reason === 'basis' && !!item.requestId && !!item.checked;
    const comparisonId = !check && (inspect || partial || item.category === 'fullMatch') ? item.requestId : null;
    const action = comparisonId ? '인용문헌 대조' : item.category === 'unresolved' ? '미판정 사유' : '판정 사유';
    const open = expanded === index;
    return <Fragment key={item.requestId ?? index}>
      <tr className="pp-usage-case">
        <th scope="row">{numberText(item.applicationNumber)}</th>
        <td>{item.requested}</td>
        <td>{noticeLabels[item.category]}</td>
        <td><div className="pp-usage-dispatch">
          <span>{item.dispatch || '—'}</span>
          {(comparisonId || inspect) && <button type="button" aria-expanded={open} onClick={() => setExpanded(open ? undefined : index)}>
            {action}<AppIcon name="arrow-down2" size={14} />
          </button>}
          {check && <button type="button" disabled={busy} onClick={() => checkBasis(item)}>
            {checking === item.requestId ? '확인 중…' : '진보성 확인'}
          </button>}
        </div></td>
      </tr>
      {open && <tr><td colSpan={4} className="pp-usage-evidence">
        {inspect && <p className="pp-usage-reason">
          <strong>{[bureauLabel(item.bureau), item.division].filter(Boolean).join(' · ')}</strong> {item.reason}
        </p>}
        {comparisonId && <NoticeEvidence item={{ requestId: comparisonId, bureau: item.bureau, demo: item.demo, manual: partial ? item.manual : undefined }}
          partial={partial} model={selectedModel} />}
      </td></tr>}
    </Fragment>;
  }

  return <div ref={list} className="pp-stat-results pp-usage-list" tabIndex={0} role="region"
    aria-label={noticeLabels[reason] + ' 의뢰 목록'}>
    {issue && <div role="alert" className="pp-hint pp-alert">{issue}</div>}
    {error ? <div role="alert" className="pp-hint pp-alert">{problem(error)}
      <button type="button" onClick={() => setRetry(retry + 1)}>다시 시도</button>
    </div> : !data ? <div className="pp-wait" role="status">불러오는 중</div> : <>
      {!data.items.length ? <p>현재 조건에 해당하는 건이 없습니다.</p>
        : <table aria-label="의뢰별 활용 판정">
          <thead><tr>
            {['출원번호', '의뢰일', '판정 유형', '발송일 · 문서명'].map(label => <th key={label} scope="col">{label}</th>)}
          </tr></thead>
          <tbody>{data.items.map(renderCase)}</tbody>
        </table>}
      <Pager label={noticeLabels[reason]} page={page} pages={detailPages(total, data)} onChange={changePage} />
    </>}
  </div>;
}
