import { useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { currentOperationMonth } from '@/app/lib/evaluation';
import { RecordDialog } from './admin-dialog';
import { BureauPicker, modelText, problem, ScopePicker, useData, usePortal } from './common';

type FilterOptions = {
  months: string[]; divisions: string[]; examiners?: string[]; models: string[]; cpcs: string[];
};
type VersionPair = { modelVersion: string; promptVersion: string };
const empty = { division: '', examiner: '', model: '', cpc: '', modelVersion: '', promptVersion: '' };
type Details = typeof empty;
type Field = keyof Details;
const labels: Record<Field, string> = {
  division: '심사과', examiner: '심사관 ID', model: 'AI 모델', cpc: 'CPC', modelVersion: '모델 버전', promptVersion: '프롬프트 버전',
};
export const initialFilters = (demo: boolean, allBureaus: boolean) => ({
  all: allBureaus ? '1' : '', month: demo ? '' : currentOperationMonth(), ...empty,
});
export type Filters = ReturnType<typeof initialFilters>;
type Drill = { drillBureau?: string; cpc4?: string };
type Range = Pick<Filters, 'all' | 'month'> & Drill;

export function statsQuery(filters: Partial<Filters> & Drill, combined: boolean) {
  const params = new URLSearchParams();
  if (combined) params.set('includeDemo', '1');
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
  if (name === 'model' || (value && (name === 'examiner' || name === 'cpc'))) {
    return { ...details, modelVersion: '', promptVersion: '', [name]: value };
  }
  if (name === 'modelVersion' && value) return { ...details, modelVersion: value, promptVersion: '' };
  return { ...details, [name]: value };
}

function DetailFilters({ admin, details, range, pinnedDivision, lists, apply, close }: {
  admin: boolean; details: Details; range: Range; pinnedDivision?: string; lists: FilterOptions;
  apply: (details: Details) => void; close: () => void;
}) {
  const { bureau, scope, dataPrefix, revision } = usePortal();
  const [draft, setDraft] = useState(details);
  const [retry, setRetry] = useState(0);
  const { examiner, model, cpc, modelVersion } = draft;
  const division = pinnedDivision ?? draft.division;
  const path = dataPrefix + '/stats/monthly?detail=';
  const narrow = !!division && !pinnedDivision;
  const options = useData<FilterOptions>(bureau, narrow
    ? path + 'filters&' + statsQuery({ ...range, division }, scope === 'combined') : '', revision + retry);
  const available = narrow ? options.data : lists;
  const versions = useData<{ items: VersionPair[] }>(bureau, model
    ? path + 'versions&' + statsQuery({ ...range, division, model, examiner, cpc }, scope === 'combined') : '', revision + retry);
  const pairs = versions.data?.items ?? [];
  const modelVersions = [...new Set(pairs.map(p => p.modelVersion).filter(Boolean))];
  const promptVersions = [...new Set(pairs.filter(p => !modelVersion || p.modelVersion === modelVersion)
    .map(p => p.promptVersion).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
  const error = options.error || versions.error;
  const ready = !!available && (!model || !!versions.data);

  function picker(name: Field, values?: string[]) {
    const selected = name === 'division' ? division : draft[name];
    const version = name === 'modelVersion' || name === 'promptVersion';
    const loading = version ? !versions.data : !values;
    const format = (value: string) => name === 'model' ? modelText(value) : value;
    const placeholder = loading ? (error ? '조회 실패' : '조회 중') : version && !values?.length ? '버전 없음' : '전체';
    return <label>{labels[name]}
      <span className="pp-stat-picker">
        <select name={name} value={selected} data-initial={name === 'division' ? '' : undefined}
          disabled={loading || (version && !values?.length) || (name === 'division' && !!pinnedDivision)}
          onChange={e => setDraft(changeDetail(draft, name, e.target.value))}>
          <option value="">{placeholder}</option>
          {selected && !values?.includes(selected) && <option value={selected}>{format(selected)}</option>}
          {values?.map(value => <option key={value} value={value}>{format(value)}</option>)}
        </select>
        <span aria-hidden="true" className="pp-chevron" />
      </span>
    </label>;
  }

  return <RecordDialog size="filters" title="상세 필터" close={close}>
    <form onSubmit={e => { e.preventDefault(); if (ready) apply(draft); }}>
      <div className="pp-stat-fields" aria-busy={!ready && !error}>
        <div>
          {picker('division', lists.divisions)}
          {admin && picker('examiner', available?.examiners)}
        </div>
        <div>
          {picker('model', available?.models)}
          {picker('cpc', available?.cpcs)}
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
        <button type="button" className="pp-stat-reset" onClick={() => setDraft(empty)}>
          <AppIcon name="refresh" size={17} />초기화
        </button>
        <button type="button" onClick={close}>취소</button>
        <button type="submit" className="pp-primary" disabled={!ready}>적용</button>
      </footer>
    </form>
  </RecordDialog>;
}

export function StatisticsFilters({ admin, filters, drillBureau, pinnedDivision, cpc4, setFilters, reset }: Drill & {
  admin: boolean; filters: Filters; pinnedDivision?: string; setFilters: (filters: Filters) => void; reset: () => void;
}) {
  const { bureau, bureaus, busy, revision, refresh, dataPrefix, scope } = usePortal();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { all, month, ...details } = filters;
  const range = { all, month, drillBureau, cpc4 };
  const choices = statsQuery({ ...range, division: pinnedDivision }, scope === 'combined');
  const options = useData<FilterOptions>(bureau, dataPrefix + '/stats/monthly?detail=filters' + (choices && '&' + choices), revision);
  const lists = options.data;
  const months = [...new Set([currentOperationMonth(), month, ...((lists ?? options.previous)?.months ?? [])].filter(Boolean))].sort().reverse();
  const index = months.indexOf(month);
  const earlier = index >= 0 ? months[index + 1] : undefined;
  const later = index > 0 ? months[index - 1] : undefined;
  const showBureau = bureaus.length > 1 && !dataPrefix && !drillBureau && !pinnedDivision;
  const active = (Object.keys(labels) as Field[]).filter(name => details[name] && !(name === 'division' && pinnedDivision));
  const defaults = initialFilters(!!dataPrefix, admin && showBureau);
  const changed = drillBureau || pinnedDivision || cpc4 || month !== defaults.month || all !== defaults.all || active.length > 0;
  const changeMonth = (month: string) => setFilters({ all, month, ...empty });
  const resetButton = changed && <button type="button" className="pp-stat-reset" disabled={busy}
    onClick={() => { trigger.current?.focus(); reset(); }}>
    <AppIcon name="refresh" size={17} />초기화
  </button>;

  return <div className="pp-stat-filters" role="group" aria-label="통계 조회 조건">
    <div className="pp-stat-toolbar">
      <div className="pp-stat-period">
        <label><span>의뢰월</span>
          <span className="pp-stat-picker">
            <select name="month" aria-label="의뢰월" value={month} disabled={busy} onChange={e => changeMonth(e.target.value)}>
              <option value="">전체 기간</option>
              {months.map(value => <option key={value} value={value}>{monthText(value)}</option>)}
            </select>
            <span aria-hidden="true" className="pp-chevron" />
          </span>
        </label>
        {months.length > 1 && <>
          <button type="button" aria-label="이전 의뢰월" title={earlier && monthText(earlier)} disabled={busy || !earlier}
            onClick={() => earlier && changeMonth(earlier)}><AppIcon name="arrow-left" size={17} /></button>
          <button type="button" aria-label="다음 의뢰월" title={later && monthText(later)} disabled={busy || !later}
            onClick={() => later && changeMonth(later)}><AppIcon name="arrow-right" size={17} /></button>
        </>}
      </div>
      {(showBureau || admin) && <div className="pp-stat-range">
        {showBureau && <span className="pp-stat-picker">
          <BureauPicker all={admin ? !!all : undefined} onChange={value => setFilters({ month, all: value ? '1' : '', ...empty })} />
          <span aria-hidden="true" className="pp-chevron" />
        </span>}
        {admin && <span className="pp-stat-picker"><ScopePicker /><span aria-hidden="true" className="pp-chevron" /></span>}
      </div>}
      {!active.length && resetButton}
      <button ref={trigger} type="button" className="pp-stat-filter-button" aria-haspopup="dialog"
        aria-label={active.length ? '상세 필터, ' + active.length + '개 적용 중' : '상세 필터'}
        disabled={busy || !lists} onClick={e => { e.currentTarget.focus(); setOpen(true); }}>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M3 7h4m5 0h9M3 17h9m5 0h4" /><circle cx="9.5" cy="7" r="2.5" /><circle cx="14.5" cy="17" r="2.5" />
        </svg>
        상세 필터{active.length > 0 && <strong>{active.length}</strong>}
      </button>
    </div>
    {active.length > 0 && <div className="pp-stat-applied" role="group" aria-label="적용된 상세 필터">
      {active.map(name => {
        const value = name === 'model' ? modelText(filters[name]) : filters[name];
        return <button type="button" className="pp-stat-chip" key={name} disabled={busy} aria-label={labels[name] + ' ' + value + ' 필터 해제'}
          onClick={() => { trigger.current?.focus(); setFilters({ all, month, ...changeDetail(details, name, '') }); }}>
          {name !== 'division' && name !== 'model' && <span>{labels[name]}</span>}
          {value}<AppIcon name="x" size={15} />
        </button>;
      })}
      {resetButton}
    </div>}
    {!!options.error && <div role="alert" className="pp-hint pp-alert">{problem(options.error)}
      <button type="button" onClick={refresh}>다시 시도</button>
    </div>}
    {open && lists && <DetailFilters admin={admin} details={details} range={range} pinnedDivision={pinnedDivision} lists={lists}
      close={() => setOpen(false)} apply={next => { setFilters({ all, month, ...next }); setOpen(false); }} />}
  </div>;
}
