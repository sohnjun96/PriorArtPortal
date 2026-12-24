import { useState } from 'react';
import { maxBureauLimit, maxExaminerLimit, type BureauIntake, type IntakePolicy } from '@/app/lib/portal/quota';
import { AdminDialog } from './admin-dialog';
import { call, Data, usePortal } from './common';

type Settings = IntakePolicy & { version: number };
type IntakeProps = { target: string; policy: Settings; used?: number };

function count(n: number | null) {
  return n === null ? '제한 없음' : n.toLocaleString('ko-KR') + '건';
}

function IntakeStatus({ policy, used }: Pick<IntakeProps, 'policy' | 'used'>) {
  const full = policy.bureauLimit !== null && used !== undefined && used >= policy.bureauLimit;
  return <span role="status" className="pp-status" data-state={policy.requestsPaused ? 'failed' : full ? 'pending' : 'complete'}>
    {policy.requestsPaused ? '접수 중지' : full ? '한도 도달' : '접수 중'}
  </span>;
}

function IntakeActions({ target, policy, used }: IntakeProps) {
  const { busy, run, refresh } = usePortal();
  const [editing, edit] = useState(false);
  const paused = policy.requestsPaused;
  // The selected bureau for notices and statistics can differ from this row.
  const save = (changes: Pick<IntakePolicy, 'limit' | 'bureauLimit'> | Pick<IntakePolicy, 'requestsPaused'>) =>
    call(target, '/admin/bureaus/' + encodeURIComponent(target) + '/policy', 'PUT', { version: policy.version, ...changes });
  function toggleIntake() {
    run(async () => {
      await save({ requestsPaused: !paused });
      refresh();
    }, target + (paused ? ' 의뢰 접수 중지를 해제했습니다.' : ' 신규 의뢰 접수를 중지했습니다.'));
  }
  return <>
    <div className="pp-row" role="group" aria-label={target + ' 의뢰 관리'}>
      <button disabled={busy} className="pp-small" aria-haspopup="dialog" onClick={() => edit(true)}>한도 수정</button>
      <button disabled={busy} className={'pp-small ' + (paused ? 'pp-primary' : 'pp-danger')} onClick={toggleIntake}>
        {paused ? '의뢰 재개' : '의뢰 중지'}
      </button>
    </div>
    {editing && <LimitEditor target={target} policy={policy} used={used} save={save} close={() => edit(false)} />}
  </>;
}

function LimitEditor({ target, policy, used, save, close }: IntakeProps & {
  save: (changes: Pick<IntakePolicy, 'limit' | 'bureauLimit'>) => Promise<unknown>; close: () => void;
}) {
  const { busy } = usePortal();
  const [limit, setLimit] = useState(String(policy.limit));
  const [total, setTotal] = useState(String(policy.bureauLimit ?? ''));
  const bureauLimit = total === '' ? null : Number(total);
  const changed = Number(limit) !== policy.limit || bureauLimit !== policy.bureauLimit;
  return <AdminDialog title={target + ' 의뢰 한도 수정'} changed={changed} close={close}
    action={{
      label: '변경 저장', disabled: !changed,
      submit: () => save({ limit: Number(limit), bureauLimit }),
      success: target + ' 의뢰 한도를 저장했습니다.',
    }}>
    <label>심사관별 의뢰 한도 (건)
      <input data-initial="" required disabled={busy} type="number" min={1} max={maxExaminerLimit} value={limit} onChange={e => setLimit(e.target.value)} />
    </label>
    <label>심사국 전체 의뢰 한도 (건)
      <input disabled={busy} type="number" min={1} max={maxBureauLimit} value={total}
        placeholder="제한 없음" onChange={e => setTotal(e.target.value)} />
      <small>비워 두면 심사국 전체 한도를 적용하지 않습니다.</small>
    </label>
    {bureauLimit !== null && used !== undefined && bureauLimit <= used &&
      <p className="pp-admin-warning" role="status">이미 {count(used)}을 접수해 이 한도에서는 새 의뢰를 받을 수 없습니다.</p>}
  </AdminDialog>;
}

const intakeNote = '취소한 의뢰는 한도에서 제외합니다. 접수를 중지해도 기존 의뢰는 계속 처리할 수 있습니다.';

export function Limits({ target, policy, used }: IntakeProps) {
  return <section className="pp-admin-panel pp-admin-limits">
    <header className="pp-head">
      <div className="pp-row">
        <h2>{target} 조사 운영 기준</h2>
        <IntakeStatus policy={policy} used={used} />
      </div>
      <IntakeActions policy={policy} target={target} used={used} />
    </header>
    <dl className="pp-meta">
      <div><dt>심사관별 의뢰 한도</dt><dd>{count(policy.limit)}</dd></div>
      <div><dt>심사국 전체 의뢰 한도</dt><dd>{count(policy.bureauLimit)}</dd></div>
      <div><dt>심사국 누적 의뢰</dt><dd>{used === undefined ? '—' : count(used)}
        {policy.bureauLimit !== null && used !== undefined &&
          <small> · {count(Math.max(0, policy.bureauLimit - used))} 남음</small>}
      </dd></div>
    </dl>
    <p>{intakeNote}</p>
  </section>;
}

export function IntakeOverview() {
  return <Data<{ items: BureauIntake[] }> path="/admin/intake">{({ items }) =>
    <section className="pp-admin-panel pp-intake" aria-labelledby="pp-intake-title">
      <header className="pp-head">
        <h2 id="pp-intake-title">전체 심사국 의뢰 현황</h2>
        <span>누적 의뢰 <strong>{count(items.reduce((sum, row) => sum + row.bureauUsed, 0))}</strong></span>
      </header>
      <div className="pp-table">
        <table aria-labelledby="pp-intake-title">
          <thead><tr>
            <th scope="col">심사국</th><th scope="col">심사관별 한도</th><th scope="col">심사국 한도</th>
            <th scope="col">현재 의뢰</th><th scope="col">남은 건수</th><th scope="col">접수 상태</th><th scope="col">관리</th>
          </tr></thead>
          <tbody>{items.map(row => {
            const remaining = row.bureauLimit === null ? null : Math.max(0, row.bureauLimit - row.bureauUsed);
            return <tr key={row.bureau}>
              <th scope="row">{row.bureau}</th>
              <td data-label="심사관별 한도">{count(row.limit)}</td>
              <td data-label="심사국 한도">{count(row.bureauLimit)}</td>
              <td data-label="현재 의뢰">{count(row.bureauUsed)}</td>
              <td data-label="남은 건수"><strong>{count(remaining)}</strong></td>
              <td><IntakeStatus policy={row} used={row.bureauUsed} /></td>
              <td><IntakeActions policy={row} target={row.bureau} used={row.bureauUsed} /></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <p>{intakeNote}</p>
    </section>
  }</Data>;
}
