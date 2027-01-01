import { useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import type { ActivityPage } from '@/app/lib/portal/activity';
import { koreaDate } from '@/app/lib/portal/prompts';
import { BureauPicker, Empty, Heading, modelText, problem, useData, usePortal } from './common';
import { Pager } from './pager';

const time = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function Summary({ summary, today }: { summary?: ActivityPage['summary']; today: boolean }) {
  const items = [
    ['users3', today ? '오늘 접속자' : '접속자', summary?.visitors],
    ['shield-user', '로그인 실패', summary?.loginFailures],
    ['file-send', '조사 의뢰', summary?.requests],
    ['inbox-in', 'AI 납품', summary?.deliveries],
    ['info-circle', '시스템 오류', summary?.errors],
  ] as const;
  return <section className="pp-stat-panel pp-stat-overview pp-activity-summary" aria-label="일별 활동 요약">
    <dl className="pp-stat-counts">
      {items.map(([icon, label, count], i) => <div key={label} data-alert={(i === 1 || i === 4) && !!count}>
        <dt>{icon === 'file-send' || icon === 'inbox-in' ? <AppIcon name={icon} filled /> : <AppIcon name={icon} />}{label}</dt>
        <dd>{count?.toLocaleString('ko-KR') ?? '—'}<span>{i === 0 ? '명' : '건'}</span></dd>
      </div>)}
    </dl>
  </section>;
}

function History({ data }: { data: ActivityPage }) {
  return <table aria-label="활동 이력">
    <thead><tr>{['일시', '사용자', '소속', '활동', '대상', '결과'].map(label =>
      <th key={label} scope="col">{label}</th>)}</tr></thead>
    <tbody>{data.items.map(item => <tr key={item.id}>
      <td><time dateTime={item.created}>{time.format(new Date(item.created))}</time></td>
      <td>{item.user}</td>
      <td>{[item.bureau, item.division].filter(Boolean).join(' · ')}</td>
      <td>{item.action}</td>
      <td data-empty={!item.target}>{item.target || '—'}{item.model && ' · ' + modelText(item.model)}
        {item.requestId && <small>요청 번호 {item.requestId}</small>}</td>
      <td><span className="pp-status" data-state={item.failed ? 'failed' : 'complete'}>{item.failed ? '실패' : '성공'}</span></td>
    </tr>)}</tbody>
  </table>;
}

export function ActivityLog() {
  const { bureau, refresh, revision } = usePortal();
  const [all, setAll] = useState(true);
  const [date, setDate] = useState('');
  const [result, setResult] = useState('');
  const [page, setPage] = useState(1);
  const today = koreaDate();
  const selected = date || today;
  const params = new URLSearchParams({ date: selected, page: String(page), result, all: all ? '1' : '0' });
  const { data, error } = useData<ActivityPage>(bureau, '/admin/activity?' + params, revision);
  function changeDate(next: string) {
    setDate(next === today ? '' : next);
    setPage(1);
  }
  return <div className="pp-stat pp-activity">
    <Heading title="활동 로그">
      <div className="pp-row pp-stat-actions">
        <BureauPicker all={all} onChange={next => { setAll(next); setPage(1); }} />
        <input type="date" aria-label="조회 날짜" value={selected} max={today}
          onChange={event => changeDate(event.target.value)} />
        <button className="pp-small" disabled={selected === today} onClick={() => changeDate('')}>오늘</button>
        <button className="pp-small" title="새로고침" aria-label="새로고침" onClick={() => { setPage(1); refresh(); }}>
          <AppIcon name="refresh" />
        </button>
      </div>
    </Heading>
    <Summary summary={data?.summary} today={selected === today} />
    <small>한국 시간 기준으로 집계합니다. 접속자는 로그인에 성공한 계정을 한 번씩 셉니다.</small>
    <section className="pp-stat-panel pp-activity-history">
      <header className="pp-head">
        <h2>활동 이력 {data && <span className="pp-stat-total">{data.total.toLocaleString('ko-KR')}건</span>}</h2>
        <select aria-label="처리 결과" value={result} onChange={event => { setResult(event.target.value); setPage(1); }}>
          <option value="">결과 전체</option><option value="success">성공</option><option value="failure">실패</option>
        </select>
      </header>
      {error ? <div role="alert" className="pp-hint pp-alert">{problem(error)} <button onClick={refresh}>다시 시도</button></div>
        : !data ? <div className="pp-wait" role="status">불러오는 중</div>
        : data.items.length ? <History data={data} /> : <Empty>조회 조건에 맞는 활동이 없습니다.</Empty>}
    </section>
    {data && <Pager label="활동 이력" page={page} pages={data.pages} onChange={next => {
      setPage(next);
      window.scrollTo(0, 0);
    }} />}
  </div>;
}
