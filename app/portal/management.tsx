import { useState } from 'react';
import { call, Data, Empty, Heading, modelText, timeText, usePortal } from './common';
import type { Actor, Organization } from './types';

type Orgs = { items: Organization[] };
type Key = { id: string; label: string; createdAt: string };
type Policy = { models: string[]; limit: number; maxCitations: number; leaseMinutes: number; version: number };
type Count = { ratings: number; cited: number; confirmed: number };
type Stats = {
  asOf: string;
  requests: number; jobs: number; delivered: number; evaluated: number; failed: number; complete: number;
  participants: number; inProgress: number; partial: number; fullyDelivered: number;
  versions: (Count & { model: string; modelVersion: string; methodVersion: string; requests: number; avgScore: number | null })[];
  models: (Count & { model: string; jobs: number; delivered: number; evaluated: number; avgScore: number | null; utilized: number; avgHours: number | null })[];
  ranks: (Count & { rank: number })[];
  paired: (Count & {model:string; peer:string; matched:number; eligible:number; avgScore:number|null})[];
};

function Credential({ label, secret, close }: { label: string; secret: string; close: () => void }) {
  const { run } = usePortal();
  return <div className="pp-hint pp-stack"><b>{label}</b><p>한 번만 표시됩니다. 안전하게 보관하세요.</p>
    <input readOnly aria-label={label} value={secret} onFocus={e => e.target.select()} autoComplete="off" />
    <div className="pp-row"><button className="pp-small" onClick={() => run(async () => {
      try { await navigator.clipboard.writeText(secret); } catch { throw new Error('입력란을 눌러 직접 복사하세요.'); }
    }, '복사했습니다.')}>복사</button><button className="pp-small" onClick={close}>확인하고 닫기</button></div>
  </div>;
}

export function Accounts() {
  const { bureau, busy, run, refresh } = usePortal();
  const [token, setToken] = useState('');
  return <>
    <Heading title="자동화 API 키" />
    <section className="pp-stack pp-card">
      <form className="pp-tools" onSubmit={e => {
        e.preventDefault(); const form = e.currentTarget;
        run(async () => {
          const issued = await call<{ key: string }>(bureau, '/me/api-keys', 'POST', { label: new FormData(form).get('label') });
          form.reset(); setToken(issued.key); refresh();
        });
      }}>
        <label>키 이름<input name="label" maxLength={80} required placeholder="1번 조사 PC" /></label>
        <button className="pp-primary" disabled={busy || !!token}>API 키 발급</button>
      </form>
      {token && <Credential label="새 API 키" secret={token} close={() => setToken('')} />}
      <details><summary>API 연결 방법</summary>
        <p>요청 헤더 <code>Authorization: Bearer &lt;API 키&gt;</code></p>
        <p>쿼리 매개변수 <code>bureau={bureau}</code></p>
      </details>
      <Data<{items: Key[]}> path="/me/api-keys">{data => data.items.length ? data.items.map(key => <div key={key.id} className="pp-line">
        <strong>{key.label}</strong><small>{timeText(key.createdAt)} 발급</small>
        <button disabled={busy} className="pp-small pp-danger" onClick={() => {
          if (confirm('이 키를 연결한 PC의 접근이 중단됩니다. 폐기할까요?')) run(async () => {
            await call(bureau, '/me/api-keys/' + key.id, 'DELETE'); setToken(''); refresh();
          }, '키를 폐기했습니다.');
        }}>폐기</button>
      </div>) : <Empty>사용 중인 키가 없습니다.</Empty>}</Data>
    </section>
  </>;
}

function OrganizationForm({ orgs, actor, label, save, disabled }: {
  orgs: Organization[]; actor?: Actor; label: string; save: (org: {bureau: string; division: string}) => void; disabled?: boolean;
}) {
  const { bureau, busy } = usePortal();
  const [name, setName] = useState(actor?.bureau || bureau);
  const divisions = orgs.find(org => org.bureau === name)?.divisions || [];
  return <form className="pp-tools" onSubmit={e => {
    e.preventDefault();
    save({ bureau: name, division: String(new FormData(e.currentTarget).get('division')) });
  }}>
    <label>소속 심사국<select value={name} onChange={e => setName(e.target.value)}>
      {orgs.map(org => <option key={org.bureau}>{org.bureau}</option>)}
    </select></label>
    <label>심사과<select required name="division" key={name} defaultValue={actor && divisions.includes(actor.division) ? actor.division : ''}>
      <option value="">심사과 선택</option>
      {divisions.map(division => <option key={division}>{division}</option>)}
    </select></label>
    <button disabled={busy || disabled} className="pp-primary">{label}</button>
  </form>;
}

export function Profile({ actor, reload }: { actor: Actor; reload: () => void }) {
  const { run, bureau } = usePortal();
  return <>
    <Heading title="내 정보" info={'사용자 번호 · ' + actor.id} />
    <Data<Orgs> path="/organizations">{({ items }) => <section className="pp-card pp-stack">
      <h2>{actor.bureau} · {actor.division}</h2>
      {actor.role === 'frontier' && <small>소속을 변경해도 담당 심사국은 유지됩니다.</small>}
      <OrganizationForm orgs={items} actor={actor} label="소속 저장" save={org => run(async () => {
        await call(bureau, '/me/profile', 'PUT', org);
        if (org.bureau !== bureau) window.location.assign('/' + encodeURIComponent(org.bureau) + '/portal');
        else reload();
      }, '소속을 변경했습니다.')} />
      <h3>이동할 수 있는 업무 공간</h3>
      <div className="pp-row">
        {items.filter(o => actor.role === 'admin' || actor.frontierBureaus.includes(o.bureau) || o.bureau === actor.bureau).map(org =>
          <a key={org.bureau} className="pp-text" href={'/' + encodeURIComponent(org.bureau) + '/portal'}>{org.bureau}</a>)}
      </div>
    </section>}</Data>
  </>;
}

function PolicyEditor() {
  const { bureau, run, busy, refresh } = usePortal();
  const path = '/admin/bureaus/' + encodeURIComponent(bureau) + '/policy';
  return <Data<Policy> path={path}>{policy => <form className="pp-card pp-stack" onSubmit={e => {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    run(async () => {
      await call(bureau, path, 'PUT', {
        version: policy.version, models: String(fields.get('models')).split(',').map(m => m.trim()).filter(Boolean),
        limit: Number(fields.get('limit')), maxCitations: Number(fields.get('maxCitations')), leaseMinutes: Number(fields.get('leaseMinutes')),
      }); refresh();
    }, '새 의뢰부터 적용합니다.');
  }}>
    <h2>{bureau} 조사 운영 기준</h2>
    <small>새 의뢰부터 적용됩니다.</small>
    <label>AI 모델 (쉼표로 구분)<input required name="models" defaultValue={policy.models.join(', ')} /></label>
    <div className="pp-grid">
      <label>심사관별 의뢰 한도 (건)<input type="number" required name="limit" min={1} max={10000} defaultValue={policy.limit} /></label>
      <label>모델별 최대 문헌 수 (건)<input type="number" required name="maxCitations" min={1} max={10} defaultValue={policy.maxCitations} /></label>
      <label>담당 시간 (분)<input type="number" required name="leaseMinutes" min={1} max={1440} defaultValue={policy.leaseMinutes} /></label>
    </div>
    <div className="pp-row"><button className="pp-primary" disabled={busy}>운영 기준 저장</button></div>
  </form>}</Data>;
}

function Permissions({ user, orgs }: { user: Actor; orgs: Organization[] }) {
  const { run, bureau, refresh, busy } = usePortal();
  const path = '/admin/users/' + user.id;
  return <details className="pp-permission">
    <summary>{user.bureau} · {user.division} · {user.role === 'admin' ? '관리자' : user.role === 'frontier' ? '프론티어' : '심사관'} <small>{user.id}</small></summary>
    {user.role === 'admin' || user.id.startsWith('sample-') ? <p>기본 계정의 권한은 이곳에서 변경할 수 없습니다.</p> :
      <form className="pp-stack" onSubmit={e => {
        e.preventDefault();
        const bureaus = new FormData(e.currentTarget).getAll('grant');
        if (user.frontierBureaus.some(name => !bureaus.includes(name)) && !confirm('담당에서 제외한 심사국의 API 키도 폐기됩니다. 변경할까요?')) return;
        run(async () => {
          await call(bureau, path + '/frontier', bureaus.length ? 'PUT' : 'DELETE', { bureaus }); refresh();
        }, '담당 심사국을 변경했습니다.');
      }}>
        <fieldset><legend>AI 프론티어 담당 심사국</legend><div className="pp-row">
          {orgs.map(({ bureau: name }) => <label className="pp-check" key={name}><input type="checkbox" name="grant" value={name}
            defaultChecked={user.frontierBureaus.includes(name)} />{name}</label>)}
        </div></fieldset>
        <div className="pp-row">
          <button disabled={busy} className="pp-small">권한 저장</button>
          <button disabled={busy} type="button" className="pp-danger pp-small" onClick={() => {
            if (confirm('이 사용자의 접속코드와 모든 API 키를 폐기하고 사용을 중지할까요?')) run(async () => {
              await call(bureau, path, 'DELETE'); refresh();
            }, '사용자 접근 권한을 회수했습니다.');
          }}>사용자 중지</button>
        </div>
      </form>}
  </details>;
}

export function Administration() {
  const { run, bureau, refresh } = usePortal();
  const [issued, setIssued] = useState<{ user: Actor; code: string }>();
  return <>
    <Heading title="운영 관리" />
    <Data<Stats> path="/stats/monthly">{stats => <Metrics stats={stats} />}</Data>
    <PolicyEditor />
    <Data<Orgs> path="/organizations">{({ items }) => <section className="pp-card pp-stack">
      <h2>새 사용자 등록</h2>
      <OrganizationForm orgs={items} label="접속코드 발급" disabled={!!issued} save={org => run(async () => {
        setIssued(await call<{ user: Actor; code: string }>(bureau, '/admin/users', 'POST', org)); refresh();
      })} />
      {issued && <Credential label={'사용자 ' + issued.user.id + '의 개인 접속코드'} secret={issued.code} close={() => setIssued(undefined)} />}
      <h2>사용자 권한</h2>
      <Data<{items: Actor[]}> path="/admin/users">{data => data.items.map(user => <Permissions key={user.id} user={user} orgs={items} />)}</Data>
    </section>}</Data>
  </>;
}

const percent = (part: number, total: number) => total > 0 ? (part / total * 100).toFixed(1) + '%' : '—';
const decimal = (n: number | null, unit: string) => n == null ? '—' : n.toFixed(2) + unit;

function Metrics({ stats }: { stats: Stats }) {
  return <dl className="pp-metrics">
    {Object.entries({
      '참여 심사관': stats.participants, '조사 의뢰': stats.requests, '일부 납품': stats.partial, '전체 납품': stats.fullyDelivered,
      '전체 평가': stats.complete, '의뢰 완료율': percent(stats.complete, stats.requests),
      '조사 중인 작업': stats.inProgress, '실패한 작업': stats.failed,
      '납품 완료율': percent(stats.fullyDelivered, stats.requests), '평가 완료율': percent(stats.complete, stats.fullyDelivered),
    }).map(([name,n]) => <div key={name}><dt>{name}</dt><dd>{n}</dd></div>)}
  </dl>;
}

function exportRows(rows: (string | number)[][]) {
  const csv = rows.map(row => row.map(cell => {
    const text = String(cell).replace(/"/g, '""');
    return '"' + (/^[=+@-]/.test(text) ? "'" : '') + text + '"';
  }).join(',')).join('\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(['\ufeff', csv], { type:'text/csv;charset=utf-8' }));
  link.download = '모델별_조사통계.csv';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function Statistics({ actor }: { actor: Actor }) {
  const { bureau, refresh } = usePortal();
  const [filter, setFilter] = useState('');
  return <>
    <Heading title="조사 통계" />
    <form className="pp-card pp-tools" onSubmit={e => {
      e.preventDefault();
      const query = new URLSearchParams();
      for (const [key, value] of new FormData(e.currentTarget)) if (String(value).trim()) query.set(key, String(value).trim());
      const next = query.size ? '?' + query : '';
      if (next === filter) refresh();
      else setFilter(next);
    }}>
      {actor.role === 'admin' && bureau !== '샘플' && <label>범위<select name="all"><option value="">{bureau}</option><option value="1">전체 심사국</option></select></label>}
      <label>신청월<input type="month" name="month" /></label>
      <label>심사과<input name="division" placeholder="전체" /></label>
      <label>모델<input name="model" placeholder="전체" /></label>
      <label>CPC<input name="cpc" placeholder="전체" /></label>
      <button className="pp-primary">조회</button>
    </form>
    <Data<Stats> path={'/stats/monthly' + filter}>{stats => {
      const columns = ['모델', '작업', '납품', '평가', '출원별 활용률', '평가 문헌', '인용 문헌', '문헌 인용률', '확정분 인용률', '평균 점수', '평균 처리시간'];
      const rows = stats.models.map(m => [modelText(m.model), m.jobs, m.delivered, m.evaluated, percent(m.utilized, m.evaluated),
        m.ratings, m.cited, percent(m.cited, m.ratings), percent(m.cited, m.confirmed), decimal(m.avgScore, '점'), decimal(m.avgHours, '시간')]);
      return <>
        <Metrics stats={stats} />
        <section className="pp-card pp-stack">
          <div className="pp-head"><h2>모델별 검색 성과</h2><button className="pp-small" disabled={!rows.length} onClick={() => exportRows([columns,...rows])}>CSV 내려받기</button></div>
          <details><summary>집계 기준 <small>· {timeText(stats.asOf)}</small></summary>
            <p>신청월 기준으로 집계하며 취소한 의뢰는 제외합니다.</p>
            <p>의뢰 완료율은 전체 의뢰 중, 평가 완료율은 납품이 끝난 의뢰 중 모든 평가를 마친 비율입니다.</p>
            <p>문헌 인용률은 평가한 전체 문헌, 확정분 인용률은 인용 여부를 결정한 문헌을 기준으로 합니다.</p>
            {!!stats.paired?.length && <p>모델 비교는 양쪽 평가가 끝난 의뢰만 포함하며 각 행은 첫 열에 표시된 모델의 성과입니다.</p>}
            <p>집계 대상이 없으면 —로 표시합니다.</p>
          </details>
          {!rows.length ? <Empty>집계할 자료가 없습니다.</Empty> : <div className="pp-table" tabIndex={0} role="region" aria-label="모델별 검색 성과">
            <table><thead><tr>{columns.map(name => <th key={name} scope="col">{name}</th>)}</tr></thead>
              <tbody>{rows.map((row,i) => <tr key={i}>{row.map((item,j) => <td key={j}>{item}</td>)}</tr>)}</tbody>
            </table></div>}
          {!!stats.paired?.length && <><h3>같은 의뢰에서 모델 비교</h3>
            <div className="pp-table" tabIndex={0} role="region" aria-label="동일 의뢰별 모델 비교">
              <table><thead><tr><th>모델</th><th>비교 상대</th><th>공동 배정</th><th>양쪽 평가</th><th>제외</th><th>평가 문헌</th><th>확정분 인용률</th><th>평균 점수</th></tr></thead>
                <tbody>{stats.paired.map((p,i) => <tr key={i}><td>{modelText(p.model)}</td><td>{modelText(p.peer)}</td>
                  <td>{p.eligible}</td><td>{p.matched}</td><td>{p.eligible-p.matched}</td><td>{p.ratings}</td>
                  <td>{percent(p.cited,p.confirmed)}</td><td>{decimal(p.avgScore,'점')}</td></tr>)}</tbody>
              </table>
            </div></>}
          {!!stats.versions?.length && <><h3>모델 및 검색 방법 버전별 성과</h3>
            <div className="pp-table" tabIndex={0} role="region" aria-label="모델 및 검색 방법 버전별 성과">
              <table><thead><tr><th>모델</th><th>모델 버전</th><th>검색 방법</th><th>의뢰</th><th>평가 문헌</th><th>인용 문헌</th><th>인용률</th><th>평균 점수</th></tr></thead>
                <tbody>{stats.versions.map((v,i) => <tr key={i}><td>{modelText(v.model)}</td><td>{v.modelVersion}</td><td>{v.methodVersion}</td>
                  <td>{v.requests}</td><td>{v.ratings}</td><td>{v.cited}</td><td>{percent(v.cited,v.ratings)}</td><td>{decimal(v.avgScore, '점')}</td></tr>)}</tbody>
              </table>
            </div></>}
          {!!stats.ranks.length && <><h3>순위별 인용률</h3><div className="pp-table" tabIndex={0} role="region" aria-label="순위별 인용률">
            <table><thead><tr><th>순위</th><th>평가 문헌</th><th>인용 여부 확정</th><th>인용 문헌</th><th>인용률</th></tr></thead>
              <tbody>{stats.ranks.map(r => <tr key={r.rank}><td>{r.rank}</td><td>{r.ratings}</td><td>{r.confirmed}</td><td>{r.cited}</td><td>{percent(r.cited,r.ratings)}</td></tr>)}</tbody>
            </table>
          </div></>}
        </section>
      </>;
    }}</Data>
  </>;
}
