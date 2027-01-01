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
export const chartSections = { evaluation: '품질평가', usage: '통지서 활용률', delivery: '납품 현황' };

function PerformanceGrid({ section, group, rows, total, graph, renderRow, nameLabel = breakdownLabels[group] }: {
  section: PerformanceSection; group: Breakdown; rows: PerformanceRow[]; total: PerformanceRow; graph: boolean;
  nameLabel?: string;
  renderRow: (row: PerformanceRow, group: Breakdown, key: string) => ReactNode;
}) {
  const options = useMemo(() => performanceGridOptions(rows, group, section, nameLabel), [rows, group, section, nameLabel]);
  const grid = useTable(options);
  const quality = section === 'evaluation';
  const label = nameLabel + '별';
  const title = label + ' ' + chartSections[section];
  const caption = title + (graph ? ' 그래프' : '');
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
      <h2>{label}</h2>
      {graph && <div className="pp-dist-legend">
        {quality
          ? scoreBands.map(({ key, label, range }) => <span key={key} data-segment={key}>{label} ({range})</span>)
          : outcomes.map(key => <span key={key} data-segment={key}>{noticeLabels[key]}</span>)}
      </div>}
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
        <tbody>{grid.getRowModel().rows.map(row => renderRow(row.original, group, row.id))}</tbody>
        {canSort && <tfoot>{renderRow(total, group, 'total')}</tfoot>}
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

export type ChartView = { section: keyof typeof chartSections; graph: boolean };
export type ChartControls = {
  view: ChartView; changeView: (next: ChartView) => void; openGroup: (bureau: string, division?: string) => void;
};

export function Charts({ stats: s, all, controls, busy, filter, only, delivery, empty }: {
  delivery: ReactNode; empty?: ReactNode;
  stats: Stats; all: boolean; controls: ChartControls; busy: boolean; filter: string; only?: 'division' | 'model';
}) {
  const [selection, setSelection] = useState<UsageSelection | QualitySelection>();
  const { view, changeView, openGroup } = controls;
  const panels = useMemo(() => breakdowns(s, only).map(group => ({ group, ...performanceRows(s, all, group) })), [s, all, only]);
  const nameLabel = only === 'model' ? 'AI 모델' : only && breakdownLabels[only];
  const total = panels[0].total;
  const section = view.section;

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

  function row(r: PerformanceRow, group: Breakdown, key: string) {
    const { section } = view;
    const { bureau, name, modelGroup } = r;
    const division = modelGroup?.kind === 'division' ? modelGroup.division : undefined;
    const drill = bureau && (group === 'bureau' || division) ? () => openGroup(bureau, division) : undefined;
    const clickable = !!drill && section === 'evaluation';
    return <tr key={key} className={drill ? 'pp-stat-group' : undefined} data-drill-row={clickable}
      onClick={clickable && !busy ? event => {
        if (!(event.target as Element).closest('td button')) drill();
      } : undefined}>
      <th scope="row">{drill ? <button type="button" disabled={busy} data-bureau={bureau} data-division={division}
        aria-label={name + (division ? ' AI 모델별 통계 보기' : ' 심사과별 통계 보기')}
        onClick={section === 'usage' ? drill : undefined}>
        {name}<AppIcon name="arrow-right" size={16} />
      </button> : name}</th>
      {section === 'evaluation' ? qualityCells(r) : usageCells(r)}
    </tr>;
  }

  return <>
    <div className="pp-stat-panel pp-chart-controls" role="group" aria-label={nameLabel ? nameLabel + '별 통계 보기 설정' : '운영 현황 보기 설정'}>
      <div className="pp-chart-group">
        <strong>조회 지표</strong>
        <div className="pp-stat-switch" role="group" aria-label="조회 지표">
          {(Object.keys(chartSections) as ChartView['section'][]).map(section =>
            <button type="button" key={section} aria-pressed={view.section === section} onClick={() => changeView({ ...view, section })}>
              {chartSections[section]}
            </button>)}
        </div>
      </div>
      <span className="pp-chart-total">
        {view.section === 'delivery'
          ? <>의뢰 {count(s.applications)} · 납품 {count(s.deliveredApplications)} · 납품률 <b>{percent(s.deliveredApplications, s.applications)}</b></>
          : view.section === 'evaluation' ? <>평가 문헌 {count(total.ratings)}</> : <>판정 {metric(total, 'classified')}</>}
      </span>
      {view.section !== 'delivery' && <button type="button" role="switch" aria-checked={view.graph} className="pp-stat-graph-toggle"
        onClick={() => changeView({ ...view, graph: !view.graph })}>
        그래프 보기<span aria-hidden="true" />
      </button>}
    </div>
    {section === 'delivery' ? delivery : !empty && panels.map(panel => <PerformanceGrid key={section + '-' + panel.group} {...panel} nameLabel={nameLabel}
      section={section} graph={view.graph} renderRow={row} />)}
    {empty}
    {selection && ('metric' in selection
      ? <QualityDialog {...selection} filter={filter} close={() => setSelection(undefined)} />
      : <UsageDialog {...selection} filter={filter} close={() => setSelection(undefined)} />)}
  </>;
}
