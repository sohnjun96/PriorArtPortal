import { Fragment, useId, useLayoutEffect, useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import type { NoticeCases, NoticeReason } from '@/app/lib/portal/notice-stats';
import { call, Heading, numberText, problem, useData, usePortal } from './common';
import { detailPages, Pager } from './pager';
import { bureauLabel, countText, noticeCount, noticeLabels, performanceScope, usageTitle,
  type Stats, type UsageRow, type UsageSelection } from './statistics-report';
import { NoticeEvidence } from './utilization';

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

export function UsagePage({ row, reason, filter, stats, inspect, source, back }: UsageSelection & {
  filter: string; stats?: Stats; inspect: boolean; source: string; back: () => void;
}) {
  const { busy } = usePortal();
  const backButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { backButton.current?.focus({ preventScroll: true }); }, []);
  const [grade, setGrade] = useState(reason);
  const [basis, setBasis] = useState<NoticeReason>('full');
  const selected = grade === 'full' ? basis : grade;
  const counts = currentCounts(stats, row);
  const count = (key: NoticeReason) => noticeCount(counts, key);
  const { params, caption } = performanceScope(row, filter);
  const grades = gradeFilters[reason];
  const scope = [caption, params.get('modelVersion') && '모델 ' + params.get('modelVersion'),
    params.get('promptVersion') && '프롬프트 ' + params.get('promptVersion'), params.get('examiner'),
    params.get('cpc') && 'CPC ' + params.get('cpc')].filter(Boolean).join(' · ');

  function choices(label: string, keys: NoticeReason[], current: NoticeReason, select: (next: NoticeReason) => void) {
    const options = keys.filter((key, index) => !index || count(key) || key === current);
    if (options.length < 2) return null;
    if (options.length === 2 && keys[0] === 'full' && current === 'full' && options[1] !== 'basis') return null;
    return <div className="pp-usage-filters" data-types={keys[0] === 'full'} role="group" aria-label={label}>
      {options.map((key, index) => <button key={key} type="button" aria-pressed={key === current}
        disabled={busy} onClick={() => select(key)}>
        {index === 0 ? (grades && key === 'full' ? '전체 유형' : '전체') : <>{noticeLabels[key]} <strong>{countText(count(key))}</strong></>}
      </button>)}
    </div>;
  }

  const types = grade === 'full' && choices('전부활용 유형',
    ['full', 'directGrant', 'noInventive', 'fullMatch', 'basis'], basis, setBasis);
  return <div className="pp-stat pp-usage-page">
    <div className="pp-stat-drill">
      <button type="button" className="pp-small" ref={backButton} disabled={busy} onClick={back}
        aria-label={source + (source === '운영 현황' ? '으로' : '로') + ' 돌아가기'}>
        <AppIcon name="arrow-left" size={17} />{source}
      </button>
    </div>
    <Heading title={usageTitle} info={scope} />
    <section className="pp-stat-panel pp-usage-details">
      <header>
        <h2>{reason === 'used' ? '전부·일부활용' : noticeLabels[reason]} <span className="pp-stat-total">{countText(count(reason))}</span></h2>
        {grades ? choices('활용 판정', grades, grade, next => { setGrade(next); setBasis('full'); }) : types}
      </header>
      {grades && types}
      <NoticeCaseList key={selected} model={row.model} filter={params.toString()} reason={selected} total={count(selected)} inspect={inspect} />
    </section>
  </div>;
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
  const id = useId();
  const params = new URLSearchParams(filter);
  params.set('detail', 'notice-cases');
  params.set('reason', reason);
  params.set('page', String(page));
  if (model) params.set('noticeModel', model);
  const { data, error } = useData<NoticeCases>(bureau, '/stats/monthly?' + params, revision + retry);
  const selectedModel = model || params.get('model') || undefined;
  const showCategory = !!gradeFilters[reason] || reason === 'full' || reason === 'novelty' || reason === 'primaryMatch';
  const showCheck = inspect && reason === 'basis';

  function checkBasis({ requestId, checked, demo, bureau: owner }: NoticeCase) {
    if (!requestId || !checked) return;
    run(async () => {
      setIssue('');
      setChecking(requestId);
      try {
        const path = (demo ? '/admin/deliveries' : '') + '/requests/' + encodeURIComponent(requestId) + '/utilization?mode=after&basis=1';
        await call(demo ? bureau : owner, path, 'POST', { checked });
        setExpanded(undefined);
        if (data?.items.length === 1 && page > 1 && !data.hasMore) setPage(page - 1);
        refresh();
      } finally { setChecking(undefined); }
    }, '첫 통지서의 진보성 여부를 통계에 반영했습니다. 기존 활용 등급은 유지했습니다.', setIssue);
  }

  function changePage(next: number) {
    setExpanded(undefined);
    setIssue('');
    setPage(next);
    list.current?.focus({ preventScroll: true });
    list.current?.scrollIntoView({ block: 'start' });
  }

  function renderCase(item: NoticeCase, index: number) {
    const partial = item.category === 'partial';
    const check = showCheck && !!item.requestId && !!item.checked;
    const comparisonId = !check && (inspect || partial || item.category === 'fullMatch') ? item.requestId : null;
    const action = comparisonId ? '인용문헌 대조' : item.category === 'unresolved' ? '미판정 사유' : '판정 사유';
    const expandable = !!comparisonId || inspect;
    const open = expanded === index;
    const number = numberText(item.applicationNumber);
    const dispatch = /^(\d{4}-\d{2}-\d{2})\s+(.+)$/.exec(item.dispatch || '');
    const application = <span className="pp-usage-application">
      <strong>{number}</strong>{!!item.manual && <span>직권</span>}
      {item.title && <small>{item.title}</small>}
    </span>;
    const toggle = () => setExpanded(open ? undefined : index);
    const organization = [!params.has('drillBureau') && bureauLabel(item.bureau),
      !params.has('division') && item.division].filter(Boolean).join(' · ');
    // The partial comparison already breaks down matches and unmatched references.
    const explanation = partial && comparisonId && !item.manual ? '' : item.reason;
    return <Fragment key={item.requestId ?? index}>
      <tr className="pp-usage-case" data-open={open} data-expandable={expandable}
        onClick={expandable ? event => { if (!(event.target as Element).closest('button')) toggle(); } : undefined}>
        <th scope="row">
          {expandable ? <button type="button" aria-label={number + ' ' + action} title={action}
            aria-expanded={open} aria-controls={open ? id + index : undefined} onClick={toggle}>
            <AppIcon name="arrow-down2" size={16} />{application}
          </button> : application}
        </th>
        <td className="pp-usage-date">{item.requested}</td>
        <td className="pp-usage-dispatch">{dispatch ? <>{dispatch[1]} <small>{dispatch[2]}</small></> : item.dispatch || '—'}</td>
        {showCategory && <td className="pp-usage-category"><span data-category={item.category}>{noticeLabels[item.category]}</span></td>}
        {showCheck && <td className="pp-usage-check">
          {check && <button type="button" disabled={busy} onClick={() => checkBasis(item)}>
            {checking === item.requestId ? '확인 중…' : '진보성 확인'}
          </button>}
        </td>}
      </tr>
      {open && <tr id={id + index}><td colSpan={showCategory || showCheck ? 4 : 3} className="pp-usage-evidence">
        {inspect && (organization || explanation) && <p className="pp-usage-reason">
          {organization && <strong>{organization}</strong>} {explanation}
        </p>}
        {comparisonId && <NoticeEvidence item={{ requestId: comparisonId, bureau: item.bureau, demo: item.demo, manual: partial ? item.manual : undefined }}
          partial={partial} model={selectedModel} />}
      </td></tr>}
    </Fragment>;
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
            <th scope="col">출원번호 · 발명의 명칭</th>
            <th scope="col" className="pp-usage-date">의뢰일</th>
            <th scope="col" className="pp-usage-dispatch">발송일 · 문서명</th>
            {showCategory && <th scope="col" className="pp-usage-category">판정 유형</th>}
            {showCheck && <th scope="col" className="pp-usage-check">진보성</th>}
          </tr></thead>
          <tbody>{data.items.map(renderCase)}</tbody>
        </table>}
      <Pager label={noticeLabels[reason]} page={page} pages={detailPages(total, data)} onChange={changePage} />
    </>}
  </div>;
}
