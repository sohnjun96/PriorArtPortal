import { useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { parseLoginId } from '@/app/lib/portal/accounts';
import { AdminDialog } from './admin-dialog';
import { call, problem, usePortal } from './common';
import type { Organization } from './types';

type Entry = { loginId: string; bureau: string; division: string };
type Existing = Entry & { id: string };
export type IssuedPassword = Entry & ({ password: string; error?: never } | { error: string; password?: never });

export function randomPassword() {
  return 'P' + btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(15))))
    .replaceAll('+', '-').replaceAll('/', '_');
}

function parseRows(text: string, orgs: Organization[]) {
  const rows: Entry[] = [];
  const seen = new Set<string>();
  const errors: string[] = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const cells = line.split(/[\t,]/).map(cell => cell.trim());
    const [name, bureau, division] = cells;
    if (rows.length === 0 && cells.join() === '아이디,심사국,심사과') continue;
    const { loginId, error } = parseLoginId(name);
    const issue = cells.length !== 3 ? '아이디, 심사국, 심사과 세 열을 입력하세요.' :
      error || (seen.has(loginId) ? '명단에 같은 아이디가 있습니다.' :
        !orgs.some(org => org.bureau === bureau && org.divisions.includes(division)) ? '담당 심사국과 심사과를 확인하세요.' : '');
    if (issue) errors.push((index + 1) + '행 · ' + issue);
    seen.add(loginId);
    rows.push({ loginId, bureau, division });
  }
  return { rows, errors };
}

export function AccountBatch({ orgs, existing, close, onIssued }: {
  existing?: Existing[];
  orgs: Organization[]; close: () => void; onIssued: (rows: IssuedPassword[]) => void;
}) {
  const { bureau, busy } = usePortal();
  const [text, setText] = useState('');
  const [done, setDone] = useState(0);
  const { rows, errors } = existing ? { rows: existing, errors: [] } : parseRows(text, orgs);
  async function create() {
    // Use the single-account endpoint for each row. A conflict must never reset
    // someone else's password or discard results for earlier successful rows.
    const results: IssuedPassword[] = [];
    for (const [index, row] of rows.entries()) {
      const password = randomPassword();
      try {
        const path = existing ? '/admin/users/' + encodeURIComponent(existing[index].id) + '/initial-password' : '/admin/users';
        await call(bureau, path, 'POST', { ...row, password });
        results.push({ ...row, password });
      } catch (error) {
        results.push({ ...row, error: problem(error) });
      }
      setDone(results.length);
    }
    onIssued(results);
  }
  return <AdminDialog title={existing ? '기존 계정 임시 비밀번호 발급' : '심사관 계정 일괄 추가'} wide
    changed={!!text.trim() || busy} close={close}
    action={{ label: existing ? rows.length + '명에게 발급' : rows.length ? rows.length + '개 계정 만들기' : '계정 만들기',
      disabled: !rows.length || errors.length > 0, submit: create }}>
    {existing ? <p>현재 검색 결과 중 비밀번호가 없는 계정입니다. 발급할 명단을 확인하세요.</p> : <>
      <p>엑셀에서 아이디, 심사국, 심사과 세 열을 순서대로 복사해 붙여넣으세요. 쉼표로 구분해도 됩니다.</p>
      <label>계정 명단
        <textarea rows={7} data-initial="" spellCheck={false} autoComplete="off" disabled={busy}
          placeholder={['아이디,심사국,심사과', ['examiner01',orgs[0].bureau,orgs[0].divisions[0]].join(',')].join('\n')}
          value={text} onChange={e => setText(e.target.value)} />
      </label>
    </>}
    <div role="status" className="pp-admin-identity">
      <strong>{busy ? done + ' / ' + rows.length + '개 처리' : '발급 대상 ' + rows.length + '명'}</strong>
      {errors.length ? <>
        {errors.slice(0, 4).map(message => <span key={message} className="pp-admin-warning">{message}</span>)}
        {errors.length > 4 && <small>그 외 {errors.length - 4}개 오류</small>}
      </> : <small>{existing ? '이미 비밀번호가 발급된 계정은 건너뜁니다.' : '기존 아이디는 건너뜁니다.'} 계정마다 다른 임시 비밀번호를 발급합니다.</small>}
    </div>
    {existing?.map(row => <div key={row.id}><strong>{row.loginId}</strong> · {row.bureau} · {row.division}</div>)}
  </AdminDialog>;
}

export function IssuedPasswords({ rows, close }: { rows: IssuedPassword[]; close: () => void }) {
  const [message, setMessage] = useState('');
  const [shown, setShown] = useState('');
  const issued = rows.filter(row => row.password);
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setMessage('복사했습니다.');
    } catch {
      setMessage('비밀번호 보기 버튼을 누르고 직접 복사하세요.');
    }
  }
  return <AdminDialog title={rows.length === 1 && issued.length === 1 ? '임시 비밀번호 발급 완료' : '계정 발급 결과'} wide
    changed={false} close={close}>
    <div className="pp-admin-identity">
      <strong>발급 {issued.length}개{issued.length < rows.length && ' · 미발급 ' + (rows.length - issued.length) + '개'}</strong>
      {issued.length > 0 && <p>임시 비밀번호는 이 창을 닫으면 다시 볼 수 없습니다. 각 사용자에게 본인의 비밀번호만 전달하세요.</p>}
    </div>
    {issued.length > 1 && <div className="pp-row">
      <button type="button" className="pp-small" onClick={() => copy(issued.map(row =>
        [row.loginId, row.bureau, row.division, row.password].join('\t')).join('\n'))}>
        <AppIcon name="copy" size={17} />발급 목록 복사
      </button>
      <small>아이디 · 심사국 · 심사과 · 임시 비밀번호 순</small>
    </div>}
    {message && <small role="status">{message}</small>}
    {rows.map(row => <div className="pp-issued-account" key={row.loginId}>
      <strong>{row.loginId} <small>{row.bureau} · {row.division}</small></strong>
      {row.password ? <div className="pp-password-field">
        <input readOnly type={shown === row.loginId ? 'text' : 'password'} value={row.password}
          aria-label={row.loginId + ' 임시 비밀번호'} autoComplete="off" onFocus={event => event.target.select()} />
        <button type="button" aria-label={row.loginId + (shown === row.loginId ? ' 비밀번호 숨기기' : ' 비밀번호 보기')}
          onClick={() => setShown(shown === row.loginId ? '' : row.loginId)}>
          <AppIcon name={shown === row.loginId ? 'eye-off' : 'eye'} size={20} />
        </button>
        <button type="button" className="pp-small" onClick={() => copy(row.password!)}><AppIcon name="copy" size={17} />복사</button>
      </div> : <span className="pp-admin-warning">{row.error}</span>}
    </div>)}
  </AdminDialog>;
}
