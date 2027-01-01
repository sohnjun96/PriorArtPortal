import { useState } from 'react';
import { project } from '@/app/lib/portal/analysis-period';
import { usePortal } from './common';
import { Grid } from './statistics-grid';
import { countText, percent, type Stats } from './statistics-report';
import { monthlyCapacity, participationReport, threshold } from './participation-report';

const people = (n: number) => n.toLocaleString('ko-KR') + '명';
const views = { requests: '의뢰 건수', participants: '참여 인원', table: '월별 표' };
type View = keyof typeof views;

export function Participation({ stats, filter, selectMonth }: {
  stats: Stats; filter: string; selectMonth: (month: string) => void;
}) {
  const { bureau, busy } = usePortal();
  const [view, setView] = useState<View>('requests');
  const { plan, series, perPerson, reached, monthly } = participationReport(stats, filter, bureau);
  const bars = view !== 'table' && !!stats.month;
  const maximum = bars ? Math.max(1, ...series.map(row => row[view])) : 1;
  const start = series.length > 0 && series.every(row => row.pending);
  if (!stats.requests) return <section className="pp-stat-panel pp-participation">
    <header>
      <h2>{plan && start ? '사업 운영 계획' : '심사관 참여와 의뢰'}</h2>
      <span>{series[0]?.month}{series.length > 1 && ' ~ ' + series[series.length - 1].month}
        {start && ' · 시작 전'}</span>
    </header>
    {plan && <dl className="pp-delivery-kpis">
      <div><dt>예상 심사관</dt><dd>{people(project.examiners)}</dd><dd>전체 심사국 기준</dd></div>
      <div><dt>1인당 월 한도</dt><dd>{countText(project.monthlyLimit)}</dd><dd>통계 산정 기준</dd></div>
      <div><dt>월 예상 최대</dt><dd>{countText(monthlyCapacity)}</dd><dd>모든 심사관이 한도까지 이용할 때</dd></div>
      <div><dt>기간 내 예상 최대</dt><dd>{countText(plan)}</dd><dd>{series.length}개월 합계</dd></div>
    </dl>}
    <div className="pp-participation-empty">
      {start ? '첫 의뢰가 접수되면 참여 인원과 월별 이용 실적을 볼 수 있습니다.' : '조건에 맞는 의뢰가 없습니다.'}
      <button type="button" className="pp-small" disabled={busy} onClick={() => selectMonth('')}>전체 기간 보기</button>
    </div>
  </section>;
  return <section className="pp-stat-panel pp-participation" aria-label="심사관 참여와 의뢰">
    <header>
      <h2>심사관 참여와 의뢰</h2>
      <span>{plan ? '예상 규모 ' + people(project.examiners) + ' × 월 ' + countText(project.monthlyLimit) +
        ' = 월 ' + countText(monthlyCapacity) : '선택한 조건의 의뢰 기준'}</span>
    </header>
    <dl className="pp-delivery-kpis">
      <div><dt>참여 심사관</dt><dd>{people(stats.participants)}</dd>
        <dd>{plan ? '예상 ' + people(project.examiners) + ' 대비 ' + percent(stats.participants,project.examiners) : '기간 내 중복 제외'}</dd></div>
      <div><dt>접수 의뢰</dt><dd>{countText(stats.requests)}</dd>
        <dd>{plan ? '예상 한도 ' + countText(plan) + ' 대비 ' + percent(stats.requests,plan) : '취소 제외 · 접수 건별 집계'}</dd></div>
      <div><dt>1인당 월평균 의뢰</dt><dd>{perPerson == null ? '—' : perPerson.toFixed(2) + '건'}</dd>
        <dd>의뢰한 달만 포함</dd></div>
      <div><dt>{threshold} 이용</dt><dd>{people(reached)}</dd>
        <dd>참여자의 {percent(reached,stats.participants)} · 중복 제외</dd></div>
    </dl>
    {series.length > 1 && <div className="pp-participation-months">
      <div className="pp-participation-tools">
        <strong>월별 현황<span className="pp-stat-print">{bars ? views[view] : views.table}</span></strong>
        {stats.month && <div className="pp-stat-switch" role="group" aria-label="월별 현황 표시">
          {(Object.keys(views) as View[]).map(key => <button type="button" key={key} aria-pressed={view === key}
            onClick={() => setView(key)}>{views[key]}</button>)}
        </div>}
      </div>
      {bars ? <div className="pp-participation-bars" data-view={view} role="group" aria-label={'월별 ' + views[view]}>
        {series.map(row => {
          const value = row[view];
          const text = row.pending ? '예정' : view === 'requests' ? countText(value) : people(value);
          return <button key={row.month} type="button" disabled={busy || row.pending}
            aria-label={row.month + ' ' + views[view] + ' ' + text + (row.pending ? '' : ' 월별 통계 보기')}
            title={row.pending ? row.month + ' 예정' : row.month + ' · ' + countText(row.requests) + ' · ' + people(row.participants)}
            onClick={() => selectMonth(row.month)}>
            <span>{row.pending ? '예정' : value.toLocaleString('ko-KR')}</span>
            <span aria-hidden="true"><i style={{ height: (value / maximum * 100) + '%' }} /></span>
            <strong>{Number(row.month.slice(5))}월</strong>
          </button>;
        })}
      </div> : <Grid table={monthly} />}
      <p>취소한 의뢰는 제외하고, 여러 AI에 배정한 의뢰도 한 건으로 셉니다. {bars
        ? '월을 누르면 해당 월의 통계를 볼 수 있습니다.' : '첫 참여와 누적은 조회 기간 안에서 집계합니다.'}</p>
    </div>}
  </section>;
}
