import { lazy, Suspense, useMemo, useState, type ReactNode } from 'react';
import { useTable } from '@tanstack/react-table';
import AppIcon from '@/app/components/app-icon';
import type { NoticeReason } from '@/app/lib/portal/notice-stats';
import { breakdownLabels, breakdowns, classified, countText as count, noticeCount, noticeLabels, outcomes, percent,
  performanceGridOptions, performanceRows, rateText, scoreBands, type ScoreBand, type Breakdown, type PerformanceRow,
  type PerformanceSection, type Stats } from './statistics-report';
import { UsageDialog, type UsageSelection } from './usage-dialog';
import { QualityDialog, qualityMetric, type QualitySelection } from './quality-dialog';

export function StatValue({ value, sample }: { value: string; sample: string }) {
  return <span className="pp-stat-value"><strong>{value}</strong> <small>({sample})</small></span>;
}

export function Overview({ stats }: { stats?: Stats }) {
  const cards = [
    ['file-send', '조사 의뢰', stats?.applications],
    ['inbox-in', '납품 완료', stats?.deliveredApplications],
    ['clipboard-check', '평가 완료', stats?.evaluatedApplications],
  ] as const;
  return <dl className="pp-stat-counts" aria-label="의뢰 및 AI 검색 결과 현황">
    {cards.map(([icon, label, value]) => <div key={label}>
      <dt><AppIcon name={icon} filled />{label}</dt>
      <dd>{value === undefined ? '—' : <>{value.toLocaleString('ko-KR')}<span>건</span></>}</dd>
    </div>)}
  </dl>;
}

const DistributionChart = lazy(() => import('./distribution-chart'));

function PerformanceGrid({ section, group, rows, total, graph, header, renderRow }: {
  section: PerformanceSection; group: Breakdown; rows: PerformanceRow[]; total: PerformanceRow; graph: boolean;
  header: ReactNode; renderRow: (row: PerformanceRow, section: PerformanceSection, key: string) => ReactNode;
}) {
  const options = useMemo(() => performanceGridOptions(rows, group, section), [rows, group, section]);
  const grid = useTable(options);
  const quality = section === 'evaluation';
  const label = breakdownLabels[group];
  const title = quality ? '품질 평가' : '활용률';
  const caption = label + '별 ' + (graph ? title + ' 그래프' : quality ? title : '통지서 활용 현황');
  const sorted = grid.getAllLeafColumns().find(column => column.getIsSorted());
  const canSort = rows.length > 1;

  function heading(id: string, span = 1) {
    const column = grid.getColumn(id)!;
    const direction = column.getIsSorted();
    const text = String(column.columnDef.header);
    return <th key={id} scope="col" rowSpan={span} aria-sort={direction ? direction === 'asc' ? 'ascending' : 'descending' : undefined}>
      {canSort && !graph ? <button type="button" onClick={column.getToggleSortingHandler()}>
        {text}<AppIcon name={!direction ? 'sort-v' : direction === 'asc' ? 'arrow-up' : 'arrow-down'} size={15} />
      </button> : text}
    </th>;
  }

  return <section className={'pp-stat-panel pp-performance-chart ' + (quality ? 'pp-quality-overview' : 'pp-notice-overview')}>
    <header>
      {header}
      {canSort && <div className="pp-performance-sort" data-graph={graph}>
        <select aria-label={title + ' 정렬 기준'} value={sorted?.id ?? ''} onChange={event => {
          const id = event.target.value;
          if (id) grid.getColumn(id)?.toggleSorting();
          else grid.resetSorting();
        }}>
          <option value="">기본 순서</option>
          {options.columns.map(({ id, header }) => <option key={id} value={id}>{header}</option>)}
        </select>
        {sorted && <button type="button" aria-label={title + (sorted.getIsSorted() === 'desc' ? ' 오름차순 정렬' : ' 내림차순 정렬')}
          onClick={sorted.getToggleSortingHandler()}>
          <AppIcon name={sorted.getIsSorted() === 'desc' ? 'arrow-down' : 'arrow-up'} size={16} />
        </button>}
      </div>}
    </header>
    <div className="pp-performance-scroll" role="region" aria-label={caption + ' 목록'} tabIndex={0}>
      <table aria-label={caption}>
        {quality && <>
          <colgroup><col /><col className="pp-rating-column" /></colgroup>
          <colgroup><col span={graph ? 1 : 3} /><col className="pp-rating-column" /></colgroup>
        </>}
        {quality ? <thead>
          <tr>
            {heading('name', graph ? 1 : 2)}
            {heading('citation', graph ? 1 : 2)}
            {graph ? <><th scope="col">품질점수 분포</th>{heading('score')}</>
              : <th scope="colgroup" colSpan={4}>품질점수</th>}
          </tr>
          {!graph && <tr>{scoreBands.map(band => heading(band.key))}{heading('score')}</tr>}
        </thead> : <thead><tr>
          {graph ? <>{heading('name')}<th scope="col">활용률</th></>
            : options.columns.map(column => heading(column.id))}
        </tr></thead>}
        <tbody>{grid.getRowModel().rows.map(row => renderRow(row.original, section, row.id))}</tbody>
        {canSort && <tfoot>{renderRow(total, section, 'total')}</tfoot>}
      </table>
    </div>
  </section>;
}

function Rating({ row, metric, busy, open }: QualitySelection & {
  busy: boolean; open: (selection: QualitySelection) => void;
}) {
  const { label, value, sample } = qualityMetric({ row, metric });
  return <td className="pp-stat-rating" data-score={metric === 'score'} data-label={metric === 'score' ? '평균 품질점수' : label}>
    {!row.ratings ? '—' : <button type="button" className="pp-rating-link" disabled={busy}
      aria-haspopup="dialog" aria-label={row.name + ' ' + label + ' ' + value + ' ' + sample + ' 상세 보기'}
      onClick={event => { event.stopPropagation(); open({ row, metric }); }}>
      <StatValue value={value} sample={sample} />
    </button>}
  </td>;
}

export type ChartView = { group: Breakdown; graph: boolean };
export type ChartControls = {
  view: ChartView; changeView: (next: ChartView) => void; openBureau: (bureau: string) => void;
};

export function Charts({ stats: s, all, controls, busy, filter }: {
  stats: Stats; all: boolean; controls: ChartControls; busy: boolean; filter: string;
}) {
  const [selection, setSelection] = useState<UsageSelection | QualitySelection>();
  const { view, changeView, openBureau } = controls;
  const groups = breakdowns(s);
  const group = groups.includes(view.group) ? view.group : 'model';
  const { rows, total } = useMemo(() => performanceRows(s, all, group), [s, all, group]);

  function action(row: PerformanceRow, reason: NoticeReason, denominator?: number) {
    const n = noticeCount(row.notice, reason);
    return {
      type: 'button', disabled: busy, 'aria-haspopup': 'dialog',
      'aria-label': [row.name, noticeLabels[reason], denominator === undefined ? count(n) : rateText(n, denominator), '상세 보기'].join(' '),
      onClick: () => setSelection({ row, reason }),
    } as const;
  }

  function metric(row: PerformanceRow, reason: NoticeReason, denominator?: number) {
    const value = noticeCount(row.notice, reason);
    const content = denominator === undefined ? count(value) : <StatValue value={percent(value, denominator)} sample={count(value)} />;
    return value ? <button className="pp-usage-link" {...action(row, reason, denominator)}>{content}</button> : content;
  }

  function bandAction(row: PerformanceRow, band: ScoreBand) {
    const n = row[band.key];
    return {
      type: 'button', disabled: busy, 'aria-haspopup': 'dialog',
      'aria-label': [row.name, band.label, band.range, rateText(n, row.ratings), '상세 보기'].join(' '),
      onClick: () => setSelection({ row, metric: 'score', band }),
    } as const;
  }

  function qualityCells(r: PerformanceRow) {
    return <>
      <Rating row={r} metric="citation" busy={busy} open={setSelection} />
      {view.graph ? <td className="pp-stat-stack" onClick={event => event.stopPropagation()}>
        {!r.ratings ? '평가 문헌 없음' : <Suspense fallback={<span>그래프 불러오는 중</span>}>
          <DistributionChart name={r.name} segments={scoreBands.map(band => ({
            key: band.key, label: band.label, value: r[band.key], action: bandAction(r, band),
          }))} />
        </Suspense>}
      </td> : scoreBands.map(band => {
        const n = r[band.key];
        const content = <StatValue value={percent(n, r.ratings)} sample={count(n)} />;
        return <td key={band.key} className="pp-score-band" data-label={band.label + ' (' + band.range + ')'}>
          {!r.ratings ? '—' : n ? <button className="pp-usage-link" {...bandAction(r, band)}>{content}</button> : content}
        </td>;
      })}
      <Rating row={r} metric="score" busy={busy} open={setSelection} />
    </>;
  }

  function usageCells(r: PerformanceRow) {
    const decided = classified(r.notice);
    if (view.graph) return <td className="pp-stat-stack">
      {!decided ? '판정 완료 건 없음' : <Suspense fallback={<span>그래프 불러오는 중</span>}>
        <DistributionChart name={r.name} segments={outcomes.map(key => ({
          key, label: noticeLabels[key], value: noticeCount(r.notice, key), action: action(r, key, decided),
        }))} />
      </Suspense>}
    </td>;
    return <>
      <td data-label="착수">{metric(r, 'started')}</td>
      {outcomes.map(key => <td key={key} data-label={noticeLabels[key]}>{metric(r, key, decided)}</td>)}
      <td data-label="신규성 부정">{metric(r, 'novelty')}</td>
      <td data-label="주인용발명">{metric(r, 'primaryMatch')}</td>
    </>;
  }

  function row(r: PerformanceRow, section: PerformanceSection, key: string) {
    const { bureau, name } = r;
    const drill = group === 'bureau' && bureau ? () => openBureau(bureau) : undefined;
    return <tr key={key} className={drill ? 'pp-stat-bureau' : undefined}
      onClick={section === 'evaluation' && !busy && drill ? event => {
        if (!(event.target as Element).closest('td button')) drill();
      } : undefined}>
      <th scope="row">{drill ? <button type="button" disabled={busy} aria-label={name + ' 심사과별 통계 보기'}
        onClick={section === 'usage' ? drill : undefined}>
        {name}<AppIcon name="arrow-right" size={16} />
      </button> : name}</th>
      {section === 'evaluation' ? qualityCells(r) : usageCells(r)}
    </tr>;
  }

  return <>
    <div className="pp-stat-panel pp-chart-controls" role="group" aria-label="품질 평가와 활용률 보기 설정">
      <div className="pp-chart-group">
        <strong>비교 기준</strong>
        <div className="pp-stat-switch" role="group" aria-label="평가와 활용률 비교 기준">
          {groups.map(key =>
            <button type="button" key={key} aria-pressed={group === key} onClick={() => changeView({ ...view, group: key })}>
              {breakdownLabels[key]}별
            </button>)}
        </div>
      </div>
      <button type="button" role="switch" aria-checked={view.graph} className="pp-stat-graph-toggle"
        aria-label="품질 평가와 활용률 그래프 보기" onClick={() => changeView({ ...view, graph: !view.graph })}>
        그래프 보기<span aria-hidden="true" />
      </button>
    </div>
    <PerformanceGrid key={group + '-evaluation'} section="evaluation" rows={rows} total={total}
      group={group} graph={view.graph} renderRow={row} header={<>
        <h2>품질 평가 <small>평가 문헌 {count(total.ratings)}</small></h2>
        {view.graph && <div className="pp-dist-legend">
          {scoreBands.map(({ key, label, range }) => <span key={key} data-segment={key}>{label} ({range})</span>)}
        </div>}
      </>} />
    <PerformanceGrid key={group + '-usage'} section="usage" rows={rows} total={total}
      group={group} graph={view.graph} renderRow={row} header={<>
        <h2>활용률 <small>판정 {metric(total, 'classified')}</small></h2>
        {view.graph && <div className="pp-dist-legend">
          {outcomes.map(key => <span key={key} data-segment={key}>{noticeLabels[key]}</span>)}
        </div>}
      </>} />
    {selection && ('metric' in selection
      ? <QualityDialog {...selection} filter={filter} close={() => setSelection(undefined)} />
      : <UsageDialog {...selection} filter={filter} close={() => setSelection(undefined)} />)}
  </>;
}
