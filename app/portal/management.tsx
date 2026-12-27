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
  const [pcName, setPcName] = useState('');
  const [saved, setSaved] = useState('');
  const [existing, setExisting] = useState('');
  function close() { setIssued(undefined); setSaved(''); setDirty(false); }
  async function issue() {
    const next = await call<Issued>(bureau, '/me/api-keys', 'POST', { label: pcName.trim() });
    setPcName(''); setExisting(''); setIssued(next); setDirty(true); refresh();
    return next.key;
  }
  function download(reuse?: string) {
    run(async () => {
      if (reuse !== undefined && !/^(?:root_)?pk_[0-9a-f]{64}$/.test(reuse)) {
        throw new Error('기존 포털 API 키 전체를 입력하세요.');
      }
      const message = await downloadPcKit(bureau, async () => reuse ?? issued?.key ?? issue());
      if (message) {
        setSaved(message);
        setExisting('');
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
        <button type="button" className="pp-primary" disabled={busy} onClick={() => download()}>
          <AppIcon name="document-download" size={20} />{issued ? '같은 키로 ZIP 받기' : '새 API 키 발급 및 ZIP 받기'}
        </button>
        {issued && <>
          <span>{issued.label}</span>
          <button className="pp-small" disabled={busy} onClick={close}>확인 후 닫기</button>
        </>}
      </div>
      {saved && <p role="status" className="pp-hint">{saved}</p>}
      {issued ? <details>
        <summary>발급한 키 확인하기</summary>
        <div className="pp-stack">
          <p>이 화면을 닫으면 포털에서 키 원문을 다시 볼 수 없습니다. ZIP을 저장하지 못했다면 위에서 같은 키로 다시 받으세요.</p>
          <input readOnly aria-label="새 API 키" value={issued.key} onFocus={e => e.target.select()} autoComplete="off" />
          <div className="pp-row"><button className="pp-small" disabled={busy} onClick={() => run(async () => {
            try { await navigator.clipboard.writeText(issued.key); } catch { throw new Error('입력란을 눌러 직접 복사하세요.'); }
          }, 'API 키를 복사했습니다.')}>키 복사</button></div>
        </div>
      </details> : <>
        <details>
          <summary>기존 API 키로 ZIP 받기</summary>
          <p>이 PC에서 사용하던 {bureau} 키를 붙여 넣으세요. 입력한 키는 이 브라우저에서 ZIP을 만들 때만 사용합니다.</p>
          <div className="pp-row pp-existing-key">
            <input type="password" aria-label="기존 포털 API 키" autoComplete="off" spellCheck={false} value={existing}
              disabled={busy} placeholder="기존 포털 API 키" onChange={e => setExisting(e.target.value)} />
            <button type="button" disabled={busy || !existing.trim()} onClick={() => download(existing.trim())}>기존 키로 ZIP 받기</button>
          </div>
        </details>
        <details>
          <summary>직접 연동용 API 키만 발급하기</summary>
          <div className="pp-row">
            <label>
              <span className="ui-sr-only">PC 이름 (선택)</span>
              <input value={pcName} onChange={e => setPcName(e.target.value)} placeholder="PC 이름 (선택)"
                autoComplete="off" maxLength={80} disabled={busy} />
            </label>
            <button disabled={busy} onClick={() => run(async () => { setSaved(''); await issue(); })}>
              <AppIcon name="key" size={21} />API 키 발급
            </button>
          </div>
        </details>
      </>}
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
