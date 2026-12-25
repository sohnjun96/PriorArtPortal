import { useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { BureauPicker, call, Data, Heading, timeText, usePortal } from './common';
import { ApiGuide } from './api-guide';
import type { Actor } from './types';

type Key = { id: string; label: string; createdAt: string };
type Issued = Pick<Key, 'id' | 'label'> & { key: string };

function Credential({ issued, close }: { issued: Issued; close: () => void }) {
  const { run } = usePortal();
  return <div className="pp-hint pp-stack">
    <div><b>{issued.label}</b><p>지금만 볼 수 있는 키입니다. 복사해 안전하게 보관하세요.</p></div>
    <input readOnly aria-label="새 API 키" value={issued.key} onFocus={e => e.target.select()} autoComplete="off" />
    <div className="pp-row"><button className="pp-small pp-primary" onClick={() => run(async () => {
      try { await navigator.clipboard.writeText(issued.key); } catch { throw new Error('입력란을 눌러 직접 복사하세요.'); }
    }, 'API 키를 복사했습니다.')}>키 복사</button><button className="pp-small" onClick={close}>확인 후 닫기</button></div>
  </div>;
}

export function Accounts() {
  const { bureau, busy, run, refresh, setDirty } = usePortal();
  const [issued, setIssued] = useState<Issued>();
  const [pcName, setPcName] = useState('');
  function close() { setIssued(undefined); setDirty(false); }
  return <>
    <Heading title="자동화 API 키">
      <div className="pp-row">
        <BureauPicker />
        <label>
          <span className="ui-sr-only">PC 이름 (선택)</span>
          <input value={pcName} onChange={e => setPcName(e.target.value)} placeholder="PC 이름 (선택)"
            autoComplete="off" maxLength={80} disabled={busy || !!issued} />
        </label>
        <button className="pp-primary" disabled={busy || !!issued} onClick={() => run(async () => {
          const next = await call<Issued>(bureau, '/me/api-keys', 'POST', { label: pcName.trim() });
          setPcName(''); setIssued(next); setDirty(true); refresh();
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
            if (confirm(key.label + '\n\n이 키를 폐기할까요? 연결된 프로그램은 더 이상 접근할 수 없습니다. 진행 중인 작업은 자동 반납되지 않습니다.')) run(async () => {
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

export function Profile({ actor }: { actor: Actor }) {
  const { bureau, bureaus } = usePortal();
  const others = [...new Set([actor.bureau, ...bureaus])].filter(name => name !== bureau);
  return <>
    <Heading title="내 정보" info={actor.loginId ? '아이디 · ' + actor.loginId : '사용자 번호 · ' + actor.id} />
    <section className="pp-card pp-stack">
      <h2>소속</h2>
      <p>{actor.bureau} · {actor.division}</p>
      {others.length > 0 && <>
        <h3>다른 심사국으로 이동</h3>
        <div className="pp-row">
          {others.map(name => <a key={name} className="pp-text"
            href={'/' + encodeURIComponent(name) + '/portal'}>{name}</a>)}
        </div>
      </>}
    </section>
  </>;
}
