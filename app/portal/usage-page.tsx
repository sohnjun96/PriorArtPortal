import { useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import type { NoticeCases, NoticeReason } from '@/app/lib/portal/notice-stats';
import type { UsageAnalysisData } from '@/app/lib/portal/usage-analysis';
import type { FamilyLink } from '@/app/lib/portal/utilization';
import { RecordDialog } from './admin-dialog';
import { call, modelText, numberText, problem, useData, usePortal } from './common';
import { detailPages, Pager } from './pager';
import { bureauLabel, countText, noticeCount, noticeLabels, usageTitle,
  type Stats, type UsageRow, type UsageSelection } from './statistics-report';
import { FamilyProof, NoticeEvidence } from './utilization';

type NoticeCase = NoticeCases['items'][number];

const gradeFilters: Partial<Record<NoticeReason, NoticeReason[]>> = {
  started: ['started', 'full', 'partial', 'none', 'unresolved'],
  classified: ['classified', 'full', 'partial', 'none'],
  used: ['used', 'full', 'partial'],
};

// A basis check can move a case between full-use categories while this page is open.
function currentCounts(stats: Stats | undefined, row: UsageRow) {
  if (!stats) return row.notice;
  const group = row.modelGroup;
  if (group?.kind === 'division') return stats.divisionPerformance?.find(d => d.bureau === group.bureau && d.division === group.division)?.notice;
  if (group?.kind === 'cpc') return stats.cpcPerformance?.find(c => c.cpc4 === group.cpc4)?.notice;
  if (row.bureau) return stats.bureauPerformance?.find(b => b.bureau === row.bureau)?.notice;
  if (row.model) return stats.noticeStats.models.find(m => m.model === row.model);
  return stats.noticeStats.total;
}

export function UsagePage({ row, reason, filter, stats, inspect }: UsageSelection & {
  filter: string; stats?: Stats; inspect: boolean;
}) {
  const { busy, bureau, revision } = usePortal();
  const cross = useData<UsageAnalysisData>(bureau, row.scoreBand ? '/stats/monthly?detail=usage-analysis&' + filter : '', revision);
  const [grade, setGrade] = useState(reason);
  const [basis, setBasis] = useState<NoticeReason>('full');
  const counts = row.scoreBand
    ? cross.data ? cross.data.bands.find(b => b.band === row.scoreBand) : row.notice
    : currentCounts(stats, row);
  const count = (key: NoticeReason) => noticeCount(counts, key);
  const grades = gradeFilters[reason];

  function choices(label: string, keys: NoticeReason[], current: NoticeReason, select: (next: NoticeReason) => void) {
    const options = keys.filter((key, index) => !index || count(key) || key === current);
    if (options.length < 2) return null;
    if (options.length === 2 && current === keys[0] && options[1] !== 'basis' && options[1] !== 'full') return null;
    return <div className="pp-report-filters" data-types={keys[0] === 'full'} role="group" aria-label={label}>
      {options.map((key, index) => <button key={key} type="button" aria-pressed={key === current}
        disabled={busy} onClick={() => select(key)}>
        {index === 0 ? (grades && key === 'full' ? '전체 유형' : '전체') : <>{noticeLabels[key]} <strong>{countText(count(key))}</strong></>}
      </button>)}
    </div>;
  }

  const onlyFull = grades && count(reason) > 0 && count(reason) === count('full');
  const types = (grade === 'full' || onlyFull) && choices('전부활용 유형',
    ['full', 'directGrant', 'noInventive', 'fullMatch', 'basis'], basis, setBasis);
  const verdicts = grades && !onlyFull && choices('활용 판정', grades, grade, next => { setGrade(next); setBasis('full'); });
  const current = grade === 'full' || (onlyFull && basis !== 'full') ? basis : grade;
  return <>
    <header className="pp-usage-heading">
      <h1>{usageTitle} <span>{reason === 'used' ? '전부·일부활용' : noticeLabels[reason]} <b>{countText(count(reason))}</b></span></h1>
      {verdicts || types}
    </header>
    <section className="pp-stat-panel pp-usage-details" aria-label="활용 판정 내역">
      {verdicts && types}
      <NoticeCaseList key={current} model={row.model} filter={filter} reason={current} total={count(current)} inspect={inspect} />
    </section>
  </>;
}

function Category({ item }: { item: NoticeCase }) {
  return <span className="pp-usage-category" data-category={item.category}>{noticeLabels[item.category]}</span>;
}

function comparisonId(item: NoticeCase, inspect: boolean) {
  // For an unclassified full-use basis, requestId authorizes the check only.
  if (item.checked || !(inspect || item.category === 'partial' || item.category === 'fullMatch')) return;
  return item.requestId;
}

function CaseDialog({ item, inspect, model, close }: {
  item: NoticeCase; inspect: boolean; model?: string; close: () => void;
}) {
  const id = comparisonId(item, inspect);
  const partial = item.category === 'partial';
  const showReason = !id || item.manual || !(partial || item.category === 'fullMatch');
  const [proof, setProof] = useState<FamilyLink>();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const context = [bureauLabel(item.bureau), item.division, model && modelText(model)].filter(Boolean).join(' · ');
  const title = id ? '인용문헌 대조' : item.category === 'unresolved' ? '미판정 사유' : '활용 판정';
  function openProof(link: FamilyLink, button: HTMLButtonElement) {
    trigger.current = button;
    setProof(link);
  }
  function back() {
    setProof(undefined);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  return <RecordDialog size={id ? 'report' : 'case'} title={proof ? '문헌 대조 근거' : title}
    close={close} back={proof ? back : undefined} backLabel="인용문헌 대조로 돌아가기">
    <div className="pp-record-scroll pp-usage-evidence" hidden={!!proof}>
      <div className="pp-usage-meta">
        <strong>{numberText(item.applicationNumber)}</strong>
        <Category item={item} />
        {!!item.manual && <span className="pp-usage-override">직권</span>}
        <small>{context}</small>
      </div>
      {item.title && <h3>{item.title}</h3>}
      <div className="pp-usage-dates"><span>의뢰 {item.requested}</span>{item.dispatch && <span>발송 {item.dispatch}</span>}</div>
      {showReason && item.reason && <p className="pp-usage-reason">{item.reason}</p>}
      {id && <NoticeEvidence item={{ requestId:id, bureau:item.bureau, demo:item.demo, manual:partial ? item.manual : undefined }}
        partial={partial} model={model} openProof={openProof} />}
    </div>
    {proof && <div className="pp-record-scroll pp-usage-proof">
      <strong>{(model ? [model] : proof.models).map(modelText).join(' · ')} {proof.name}</strong>
      <FamilyProof link={proof} />
    </div>}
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
  const [selected, setSelected] = useState<NoticeCase>();
  const list = useRef<HTMLDivElement>(null);
  const params = new URLSearchParams(filter);
  params.set('detail', 'notice-cases');
  params.set('reason', reason);
  params.set('page', String(page));
  if (model) params.set('noticeModel', model);
  const { data, error } = useData<NoticeCases>(bureau, '/stats/monthly?' + params, revision + retry);
  const selectedModel = model || params.get('model') || undefined;
  const showCheck = inspect && reason === 'basis';

  function checkBasis({ requestId, checked, demo, bureau: owner }: NoticeCase) {
    if (!requestId || !checked) return;
    run(async () => {
      setIssue('');
      setChecking(requestId);
      try {
        const path = (demo ? '/admin/deliveries' : '') + '/requests/' + encodeURIComponent(requestId) + '/utilization?mode=after&basis=1';
        await call(demo ? bureau : owner, path, 'POST', { checked });
        if (data?.items.length === 1 && page > 1 && !data.hasMore) setPage(page - 1);
        refresh();
      } finally { setChecking(undefined); }
    }, '첫 통지서의 진보성 여부를 통계에 반영했습니다. 기존 활용 등급은 유지했습니다.', setIssue);
  }

  function changePage(next: number) {
    setIssue('');
    setPage(next);
    list.current?.focus({ preventScroll: true });
    list.current?.scrollIntoView({ block: 'start' });
  }

  function renderCase(item: NoticeCase, index: number) {
    const number = numberText(item.applicationNumber);
    const dispatch = /^(\d{4}-\d{2}-\d{2})\s+(.+)$/.exec(item.dispatch || '');
    const action = comparisonId(item, inspect) ? '인용문헌 대조' : item.category === 'unresolved' ? '미판정 사유' : '판정 상세';
    return <tr key={item.requestId ?? index} className="pp-usage-case"
      onClick={event => {
        if ((event.target as Element).closest('button') || window.getSelection()?.toString()) return;
        event.currentTarget.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')?.click();
      }}>
      <th scope="row">
        <button type="button" aria-haspopup="dialog" aria-label={number + ' ' + action} title={action}
          onClick={event => { event.currentTarget.focus({ preventScroll: true }); setSelected(item); }}>
          {number}{!!item.manual && <span className="pp-usage-override">직권</span>}
        </button>
      </th>
      <td className="pp-usage-date">{item.requested}</td>
      <td className="pp-usage-type"><Category item={item} /></td>
      <td className="pp-usage-dispatch">
        <div>{dispatch ? <><time>{dispatch[1]}</time> <span>{dispatch[2]}</span></> : item.dispatch || '—'}
          {!showCheck && <AppIcon name="arrow-right2" size={16} />}
        </div>
      </td>
      {showCheck && <td className="pp-usage-check">
        {item.requestId && item.checked && <button type="button" disabled={busy} onClick={() => checkBasis(item)}>
          {checking === item.requestId ? '확인 중…' : '진보성 확인'}
        </button>}
      </td>}
    </tr>;
  }

  return <div ref={list} className="pp-stat-results pp-usage-list" tabIndex={-1} role="region"
    aria-label={noticeLabels[reason] + ' 의뢰 목록'}>
    {issue && <div role="alert" className="pp-hint pp-alert">{issue}</div>}
    {error ? <div role="alert" className="pp-hint pp-alert">{problem(error)}
      <button type="button" onClick={() => setRetry(retry + 1)}>다시 시도</button>
    </div> : !data ? <div className="pp-wait" role="status">불러오는 중</div> : <>
      {!data.items.length ? <p>현재 조건에 해당하는 건이 없습니다.</p>
        : <table aria-label="의뢰별 활용 판정">
          <thead><tr>
            <th scope="col">출원번호</th>
            <th scope="col" className="pp-usage-date">의뢰일</th>
            <th scope="col" className="pp-usage-type">판정 유형</th>
            <th scope="col" className="pp-usage-dispatch">발송일 · 문서명</th>
            {showCheck && <th scope="col" className="pp-usage-check">진보성</th>}
          </tr></thead>
          <tbody>{data.items.map(renderCase)}</tbody>
        </table>}
      <Pager label={noticeLabels[reason]} page={page} pages={detailPages(total, data)} onChange={changePage} />
    </>}
    {selected && <CaseDialog item={selected} inspect={inspect} model={selectedModel} close={() => setSelected(undefined)} />}
  </div>;
}
