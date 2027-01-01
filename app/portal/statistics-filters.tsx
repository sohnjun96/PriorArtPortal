import { useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { currentOperationMonth } from '@/app/lib/evaluation';
import { inProject, isProjectPeriod, project, projectEnd, projectMonths, projectPeriod } from '@/app/lib/portal/analysis-period';
import { RecordDialog } from './admin-dialog';
import { BureauPicker, modelText, problem, useData, usePortal } from './common';

type FilterOptions = {
  months: string[]; divisions: string[]; examiners?: string[]; models: string[]; cpcs: string[];
};
type VersionPair = { modelVersion: string; promptVersion: string };
const empty = { division: '', examiner: '', model: '', subclass: '', cpc: '', modelVersion: '', promptVersion: '' };
type Details = typeof empty;
type Field = keyof Details;
const labels: Record<Field, string> = {
  division: '심사과', examiner: '심사관 ID', model: 'AI 모델', subclass: 'CPC 서브클래스', cpc: 'CPC', modelVersion: '모델 버전', promptVersion: '프롬프트 버전',
};
export const initialFilters = (allBureaus: boolean, detailed = false) => ({
  all: allBureaus ? '1' : '', ...(detailed ? projectPeriod : { month: currentOperationMonth(), span: '' }), ...empty,
});
export type Filters = ReturnType<typeof initialFilters>;
type Drill = { drillBureau?: string; cpc4?: string; primary?: string };
type Range = Pick<Filters, 'all' | 'month' | 'span'> & Drill;

export function statsQuery(filters: Partial<Filters> & Drill) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(filters)) if (value) params.set(name, value);
  if (filters.cpc) params.set('cpcExact', '1');
  return params.toString();
}

function monthText(month: string) {
  return month.slice(0, 4) + '년 ' + Number(month.slice(5)) + '월';
}

// Clearing a condition broadens the choices. Only versions require a selected model.
function changeDetail(details: Details, name: Field, value: string): Details {
  if (name === 'division' && value) return { ...empty, division: value };
  if (name === 'subclass' && value) return { ...details, subclass: value, cpc: '', modelVersion: '', promptVersion: '' };
  if (name === 'model' || (value && (name === 'examiner' || name === 'cpc'))) {
    return { ...details, modelVersion: '', promptVersion: '', [name]: value };
  }
  if (name === 'modelVersion' && value) return { ...details, modelVersion: value, promptVersion: '' };
  return { ...details, [name]: value };
}

function DetailFilters({ admin, detailed, details, range, pinnedDivision, lists, apply, close }: {
  admin: boolean; detailed: boolean; details: Details; range: Range; pinnedDivision?: string; lists: FilterOptions;
  apply: (details: Details) => void; close: () => void;
}) {
  const { bureau, revision } = usePortal();
  const [draft, setDraft] = useState(details);
  const [search, setSearch] = useState('');
  const [retry, setRetry] = useState(0);
  const { examiner, model, cpc, subclass, modelVersion } = draft;
  const division = pinnedDivision ?? draft.division;
  const path = '/stats/monthly?detail=';
  const narrow = !!division && !pinnedDivision;
  const options = useData<FilterOptions>(bureau, narrow
    ? path + 'filters&' + statsQuery({ ...range, division }) : '', revision + retry);
  const available = narrow ? options.data : lists;
  const versions = useData<{ items: VersionPair[] }>(bureau, model
    ? path + 'versions&' + statsQuery({ ...range, division, model, examiner, subclass, cpc }) : '', revision + retry);
  const prefix = (code: string) => code.replace(/[ \t]/g, '').slice(0,4);
  const subclasses = available && [...new Set(available.cpcs.map(prefix).filter(v => /^[A-Z]\d{2}[A-Z]$/.test(v)))];
  const pairs = versions.data?.items ?? [];
  const modelVersions = [...new Set(pairs.map(p => p.modelVersion).filter(Boolean))];
  const promptVersions = [...new Set(pairs.filter(p => !modelVersion || p.modelVersion === modelVersion)
    .map(p => p.promptVersion).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
  const error = options.error || versions.error;
  const ready = !!available && (!model || !!versions.data);
  const findExaminer = detailed && admin && (available?.examiners?.length ?? 0) > 30;
  const term = search.trim().normalize('NFKC').toLowerCase();
  const examiners = findExaminer && term
    ? available?.examiners?.filter(id => id.toLowerCase().includes(term)) : available?.examiners;
  const pickingExaminer = findExaminer && !!term && !examiner;

  function picker(name: Field, values?: string[]) {
    const selected = name === 'division' ? division : draft[name];
    const version = name === 'modelVersion' || name === 'promptVersion';
    const loading = version ? !versions.data : !values;
    const format = (value: string) => name === 'model' ? modelText(value) : value;
    const placeholder = loading ? (error ? '조회 실패' : '조회 중') : version && !values?.length ? '버전 없음'
      : name === 'examiner' && pickingExaminer ? 'ID 선택' : '전체';
    return <label>{labels[name]}
      <span className="pp-stat-picker">
        <select name={name} value={selected} data-initial={name === 'division' ? '' : undefined}
          disabled={loading || (version && !values?.length) || (name === 'division' && !!pinnedDivision)}
          onChange={e => {
            if (name === 'division') setSearch('');
            setDraft(changeDetail(draft, name, e.target.value));
          }}>
          <option value="">{placeholder}</option>
          {selected && !values?.includes(selected) && <option value={selected}>{format(selected)}</option>}
          {values?.map(value => <option key={value} value={value}>{format(value)}</option>)}
        </select>
        <AppIcon name="arrow-down2" size={17} />
      </span>
    </label>;
  }

  return <RecordDialog size="filters" title="상세 필터" close={close}>
    <form onSubmit={e => { e.preventDefault(); if (ready && !pickingExaminer) apply(draft); }}>
      <div className="pp-stat-fields" aria-busy={!ready && !error}>
        <div>
          {picker('division', lists.divisions)}
          {findExaminer && <label>심사관 ID 검색
            <input type="search" value={search} placeholder="ID 일부 입력" onChange={e => {
              const input = e.target.value;
              const exact = input.trim().normalize('NFKC').toLowerCase();
              setSearch(input);
              setDraft(changeDetail(draft, 'examiner', available?.examiners?.find(id => id.toLowerCase() === exact) ?? ''));
            }} />
          </label>}
          {admin && picker('examiner', examiners)}
          {pickingExaminer && <small role="status">{examiners?.length
            ? '검색 결과 ' + examiners.length.toLocaleString('ko-KR') + '명 · 목록에서 선택하세요.'
            : '일치하는 심사관 ID가 없습니다.'}</small>}
        </div>
        <div>
          {picker('model', available?.models)}
          {detailed && !range.cpc4 && picker('subclass', subclasses)}
          {picker('cpc', available?.cpcs.filter(v => !subclass || prefix(v) === subclass))}
        </div>
        {model && <div>
          {picker('modelVersion', modelVersions)}
          {picker('promptVersion', promptVersions)}
        </div>}
        {!!error && <div role="alert" className="pp-hint pp-alert">{problem(error)}
          <button type="button" onClick={() => setRetry(retry + 1)}>다시 시도</button>
        </div>}
      </div>
      <footer className="pp-row">
        <button type="button" className="pp-stat-reset" onClick={() => { setSearch(''); setDraft(empty); }}>
          <AppIcon name="restart" size={18} />초기화
        </button>
        <button type="button" onClick={close}>취소</button>
        <button type="submit" className="pp-primary" disabled={!ready || pickingExaminer}>적용</button>
      </footer>
    </form>
  </RecordDialog>;
}

export function StatisticsFilters({ admin, detailed, filters, drillBureau, pinnedDivision, cpc4, primary, setFilters, reset, resetGroup }: Drill & {
  admin: boolean; detailed: boolean; filters: Filters; pinnedDivision?: string; setFilters: (filters: Filters) => void; reset: () => void; resetGroup: boolean;
}) {
  const { bureau, bureaus, busy, revision, refresh } = usePortal();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { all, month, span, ...details } = filters;
  const range = { all, month, span, drillBureau, cpc4, primary };
  const choices = statsQuery({ ...range, division: pinnedDivision });
  const options = useData<FilterOptions>(bureau, '/stats/monthly?detail=filters' + (choices && '&' + choices), revision);
  const lists = options.data;
  const annual = detailed && isProjectPeriod(month, Number(span));
  const months = [...new Set([currentOperationMonth(), month, ...(detailed ? projectMonths : []),
    ...((lists ?? options.previous)?.months ?? [])].filter(Boolean))].sort().reverse();
  const index = months.indexOf(month);
  const earlier = index >= 0 ? months[index + 1] : undefined;
  const later = index > 0 ? months[index - 1] : undefined;
  const showBureau = (admin || bureaus.length > 1) && !drillBureau && !pinnedDivision;
  const active = (Object.keys(labels) as Field[]).filter(name => details[name] && !(name === 'division' && pinnedDivision));
  const defaults = initialFilters(admin && bureaus.length > 1, detailed);
  const changed = resetGroup || span !== defaults.span || month !== defaults.month || (showBureau && all !== defaults.all) || active.length > 0;
  const allowed = (month: string, size: number) => !projectMonths.includes(month) || inProject(month, size);
  const changeMonth = (month: string) => {
    const period = month === 'project' ? projectPeriod
      : { month, span: !annual && month && allowed(month, Number(span || 1)) ? span : '' };
    setFilters({ all, ...period, ...(detailed ? details : empty) });
  };
  const resetButton = changed && <button type="button" className="pp-stat-reset" disabled={busy}
    onClick={() => { trigger.current?.focus(); reset(); }}>
    <AppIcon name="restart" size={18} />초기화
  </button>;

  return <div className="pp-stat-filters" role="group" aria-label="통계 조회 조건">
    <div className="pp-stat-toolbar">
      <div className="pp-stat-period" data-project={annual}>
        <label><span>{annual ? '조회 기간' : span ? '종료월' : '의뢰월'}</span>
          <span className="pp-stat-picker">
            <select name="month" aria-label="의뢰월" value={annual ? 'project' : month} disabled={busy} onChange={e => changeMonth(e.target.value)}>
              {detailed && <option value="project">사업 기간 ({project.start.replace('-','.')} ~ {projectEnd.replace('-','.')})</option>}
              <option value="">전체 기간</option>
              {months.map(value => <option key={value} value={value}>{monthText(value)}</option>)}
            </select>
            <AppIcon name="arrow-down2" size={17} />
          </span>
        </label>
        {!annual && months.length > 1 && <>
          <button type="button" aria-label="이전 의뢰월" title={earlier && monthText(earlier)} disabled={busy || !earlier}
            onClick={() => earlier && changeMonth(earlier)}><AppIcon name="arrow-left2" /></button>
          <button type="button" aria-label="다음 의뢰월" title={later && monthText(later)} disabled={busy || !later}
            onClick={() => later && changeMonth(later)}><AppIcon name="arrow-right2" /></button>
        </>}
      </div>
      {detailed && month && !annual && <span className="pp-stat-picker pp-span-picker">
        <select aria-label="조회 기간" value={span} disabled={busy} onChange={e => setFilters({ ...filters, span: e.target.value })}>
          {[1,3,6,12].map(size => <option key={size} value={size === 1 ? '' : size} disabled={!allowed(month,size)}>{size}개월</option>)}
        </select><AppIcon name="arrow-down2" size={17} />
      </span>}
      {showBureau && <span className="pp-stat-picker pp-stat-bureau-picker">
        <BureauPicker showSingle={admin} all={admin ? !!all : undefined} onChange={value => setFilters({ month, span, all: value ? '1' : '', ...empty })} />
        <AppIcon name="arrow-down2" size={17} />
      </span>}
      {!active.length && resetButton}
      <button ref={trigger} type="button" className="pp-stat-filter-button" aria-haspopup="dialog"
        aria-label={active.length ? '상세 필터, ' + active.length + '개 적용 중' : '상세 필터'}
        disabled={busy || !lists} onClick={e => { e.currentTarget.focus(); setOpen(true); }}>
        <AppIcon name="tuning4" />
        상세 필터{active.length > 0 && <strong>{active.length}</strong>}
      </button>
    </div>
    {active.length > 0 && <div className="pp-stat-applied" role="group" aria-label="적용된 상세 필터">
      {active.map(name => {
        const value = name === 'model' ? modelText(filters[name]) : filters[name];
        return <button type="button" className="pp-stat-chip" key={name} disabled={busy} aria-label={labels[name] + ' ' + value + ' 필터 해제'}
          onClick={() => { trigger.current?.focus(); setFilters({ all, month, span, ...changeDetail(details, name, '') }); }}>
          {name !== 'division' && name !== 'model' && <span>{labels[name]}</span>}
          {value}<AppIcon name="x" size={15} />
        </button>;
      })}
      {resetButton}
    </div>}
    {!!options.error && <div role="alert" className="pp-hint pp-alert">{problem(options.error)}
      <button type="button" onClick={refresh}>다시 시도</button>
    </div>}
    {open && lists && <DetailFilters admin={admin} detailed={detailed} details={details} range={range} pinnedDivision={pinnedDivision} lists={lists}
      close={() => setOpen(false)} apply={next => { setFilters({ all, month, span, ...next }); setOpen(false); }} />}
  </div>;
}
