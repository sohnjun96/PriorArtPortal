import { useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { BureauPicker, call, Data, Heading, timeText, usePortal } from './common';
import { ApiGuide, downloadPcKit } from './api-guide';
import type { Actor } from './types';

type Key = { id: string; label: string; createdAt: string };
type Issued = Pick<Key, 'id' | 'label'> & { key: string };

export function Accounts() {
  const { bureau, busy, run, refresh, setDirty } = usePortal();
  const [issued, setIssued] = useState<Issued>();
  const [saved, setSaved] = useState('');
  function close() { setIssued(undefined); setSaved(''); setDirty(false); }
  async function getKey() {
    if (issued) return issued.key;
    const next = await call<Issued>(bureau, '/me/api-keys', 'POST', {});
    setIssued(next); setDirty(true); refresh();
    return next.key;
  }
  function download() {
    run(async () => {
      const message = await downloadPcKit(bureau, getKey);
      if (message) {
        setSaved(message);
        setDirty(false);
      }
    });
  }
  return <>
    <Heading title="자동화 API 키" />
    <ApiGuide bureau={bureau}>
      <p><strong>{bureau}</strong> 업무 공간의 주소와 심사국을 자동으로 설정합니다. PC마다 별도 키를 사용하세요.
        <strong> ZIP과 <code>pc-settings.json</code>에 키가 평문으로 저장됩니다. 다른 사람과 공유하거나 AI에 첨부하지 마세요.</strong></p>
      <div className="pp-row">
        <button type="button" className="pp-primary" disabled={busy} onClick={download}>
          <AppIcon name="document-download" size={20} />{issued ? '같은 키로 ZIP 다시 받기' : '새 API 키 발급 및 ZIP 받기'}
        </button>
      </div>
      {issued && <div className="pp-hint pp-issued-key">
        <div className="pp-head">
          <strong>새 API 키 <small>{issued.label}</small></strong>
          <div className="pp-row">
            <button type="button" className="pp-small" disabled={busy} onClick={() => run(async () => {
              try { await navigator.clipboard.writeText(issued.key); } catch { throw new Error('키를 선택해 직접 복사하세요.'); }
            }, 'API 키를 복사했습니다.')}><AppIcon name="copy" size={17} />키 복사</button>
            <button type="button" className="pp-small" disabled={busy} onClick={close}>확인 후 닫기</button>
          </div>
        </div>
        <textarea readOnly aria-label="새 API 키" value={issued.key} onFocus={e => e.target.select()}
          rows={3} spellCheck={false} autoComplete="off" />
        <p>이 키는 ZIP에 자동으로 포함됩니다. 이 화면을 닫으면 포털에서 키 원문을 다시 볼 수 없습니다.</p>
        {saved && <p role="status">{saved}</p>}
      </div>}
    </ApiGuide>
    <section className="pp-card pp-stack">
      <Data<{items: Key[]}> path="/me/api-keys">{({ items }) => <>
        <div className="pp-head"><h2>사용 중인 키 <small>{items.length} / 10</small></h2>
          <div className="pp-row"><small>{bureau} 전용</small><BureauPicker /></div>
        </div>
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
