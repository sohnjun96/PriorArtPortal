import { useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { BureauPicker, call, Data, Heading, timeText, usePortal } from './common';
import { ApiGuide } from './api-guide';
import type { Actor, Organization } from './types';

type Orgs = { items: Organization[] };
type Key = { id: string; label: string; createdAt: string };
type Issued = Pick<Key, 'id' | 'label'> & { key: string };

function Credential({ issued, close }: { issued: Issued; close: () => void }) {
  const { run } = usePortal();
  return <div className="pp-hint pp-stack">
    <div><b>{issued.label}</b><p>키는 한 번만 표시됩니다. 지금 복사해 안전하게 보관하세요.</p></div>
    <input readOnly aria-label="새 API 키" value={issued.key} onFocus={e => e.target.select()} autoComplete="off" />
    <div className="pp-row"><button className="pp-small pp-primary" onClick={() => run(async () => {
      try { await navigator.clipboard.writeText(issued.key); } catch { throw new Error('입력란을 눌러 직접 복사하세요.'); }
    }, 'API 키를 복사했습니다.')}>키 복사</button><button className="pp-small" onClick={close}>확인 후 닫기</button></div>
  </div>;
}

export function Accounts() {
  const { bureau, busy, run, refresh, setDirty } = usePortal();
  const [issued, setIssued] = useState<Issued>();
  function close() { setIssued(undefined); setDirty(false); }
  return <>
    <Heading title="자동화 API 키">
      <div className="pp-row">
        <BureauPicker />
        <button className="pp-primary" disabled={busy || !!issued} onClick={() => run(async () => {
          const next = await call<Issued>(bureau, '/me/api-keys', 'POST');
          setIssued(next); setDirty(true); refresh();
        })}><AppIcon name="key" size={21} />API 키 발급</button>
      </div>
    </Heading>
    <section className="pp-card pp-stack">
      {issued && <Credential issued={issued} close={close} />}
      <Data<{items: Key[]}> path="/me/api-keys">{({ items }) => <>
        <div className="pp-head"><h2>사용 중인 키 <small>{items.length} / 10</small></h2><small>{bureau} 전용</small></div>
        {items.map(key => <div key={key.id} className="pp-line">
          <strong>{key.label}</strong><small>{timeText(key.createdAt)} 발급</small>
          <button disabled={busy} className="pp-small pp-danger" aria-label={key.label + ' 폐기'} onClick={() => {
            if (confirm(key.label + '\n\n이 키를 폐기할까요? 연결된 프로그램은 더 이상 접근할 수 없습니다.')) run(async () => {
              await call(bureau, '/me/api-keys/' + key.id, 'DELETE');
              if (issued?.id === key.id) close();
              refresh();
            }, '키를 폐기했습니다.');
          }}>폐기</button>
        </div>)}
      </>}</Data>
    </section>
    <ApiGuide bureau={bureau} />
  </>;
}

function OrganizationForm({ orgs, actor, save }: {
  orgs: Organization[]; actor: Actor; save: (org: {bureau: string; division: string}) => void;
}) {
  const { busy } = usePortal();
  const [name, setName] = useState(actor.bureau);
  const divisions = orgs.find(org => org.bureau === name)?.divisions || [];
  return <form className="pp-tools" onSubmit={e => {
    e.preventDefault();
    save({ bureau: name, division: String(new FormData(e.currentTarget).get('division')) });
  }}>
    <label>심사국<select value={name} onChange={e => setName(e.target.value)}>
      {orgs.map(org => <option key={org.bureau}>{org.bureau}</option>)}
    </select></label>
    <label>심사과<select required name="division" key={name} defaultValue={divisions.includes(actor.division) ? actor.division : ''}>
      <option value="">심사과 선택</option>
      {divisions.map(division => <option key={division}>{division}</option>)}
    </select></label>
    <button disabled={busy} className="pp-primary">소속 저장</button>
  </form>;
}

export function Profile({ actor, reload }: { actor: Actor; reload: () => void }) {
  const { run, bureau } = usePortal();
  return <>
    <Heading title="내 정보" info={actor.loginId ? '아이디 · ' + actor.loginId : '사용자 번호 · ' + actor.id} />
    <Data<Orgs> path="/organizations">{({ items }) => {
      const others = items.filter(o => o.bureau !== bureau &&
        (actor.role === 'admin' || actor.frontierBureaus.includes(o.bureau) || o.bureau === actor.bureau));
      return <section className="pp-card pp-stack">
        <h2>소속 변경</h2>
        {actor.role === 'frontier' && <small>소속을 변경해도 담당 심사국은 유지됩니다.</small>}
        <OrganizationForm orgs={items} actor={actor} save={org => run(async () => {
          await call(bureau, '/me/profile', 'PUT', org);
          if (org.bureau !== bureau) window.location.assign('/' + encodeURIComponent(org.bureau) + '/portal');
          else reload();
        }, '소속을 변경했습니다.')} />
        {others.length > 0 && <>
          <h3>다른 심사국으로 이동</h3>
          <div className="pp-row">
            {others.map(org => <a key={org.bureau} className="pp-text"
              href={'/' + encodeURIComponent(org.bureau) + '/portal'}>{org.bureau}</a>)}
          </div>
        </>}
      </section>;
    }}</Data>
  </>;
}
