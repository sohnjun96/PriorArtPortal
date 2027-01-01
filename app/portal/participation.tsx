import { useState } from 'react';
import { usePortal } from './common';
import { Grid } from './statistics-grid';
import { countText, type Stats } from './statistics-report';
import { participationReport } from './participation-report';

const people = (n: number) => n.toLocaleString('ko-KR') + '명';
const views = { requests: '의뢰 건수', participants: '참여 인원', table: '월별 표' };
type View = keyof typeof views;

export function Participation({ stats, span, selectMonth }: {
  stats: Stats; span: number; selectMonth: (month: string) => void;
}) {
  const { busy } = usePortal();
  const [view, setView] = useState<View>('requests');
  const { series, perPerson, monthly } = participationReport(stats, span);
  const bars = view !== 'table' && !!stats.month;
  const maximum = bars ? Math.max(1, ...series.map(row => row[view])) : 1;
  return <section className="pp-stat-panel pp-participation" aria-label="심사관 참여와 의뢰">
    <header><h2>심사관 참여와 의뢰</h2></header>
    <dl className="pp-delivery-kpis">
      <div><dt>참여 심사관</dt><dd>{people(stats.participants)}</dd><dd>기간 내 중복 제외</dd></div>
      <div><dt>접수 의뢰</dt><dd>{countText(stats.requests)}</dd><dd>취소 건 제외</dd></div>
      <div><dt>1인당 월평균 의뢰</dt><dd>{perPerson == null ? '—' : perPerson.toFixed(2) + '건'}</dd>
        <dd>의뢰한 달만 포함</dd></div>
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
          const text = view === 'requests' ? countText(value) : people(value);
          return <button key={row.month} type="button" disabled={busy || !value}
            aria-label={row.month + ' ' + views[view] + ' ' + text + (value ? ' 월별 통계 보기' : '')}
            title={row.month + ' · ' + countText(row.requests) + ' · ' + people(row.participants)}
            onClick={() => selectMonth(row.month)}>
            <span>{value.toLocaleString('ko-KR')}</span>
            <span aria-hidden="true"><i style={{ height: (value / maximum * 100) + '%' }} /></span>
            <strong>{Number(row.month.slice(5))}월</strong>
          </button>;
        })}
      </div> : <Grid table={monthly} />}
      <p>여러 AI에 배정한 의뢰도 한 건으로 셉니다. {bars
        ? '월을 누르면 해당 월의 통계를 볼 수 있습니다.' : '첫 참여와 누적은 조회 기간 안에서 집계합니다.'}</p>
    </div>}
  </section>;
}
