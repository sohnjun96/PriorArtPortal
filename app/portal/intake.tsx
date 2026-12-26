import { useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import type { PortalNotice } from '@/app/lib/portal/notice';
import { maxBureauLimit, maxExaminerLimit, type BureauIntake, type IntakePolicy } from '@/app/lib/portal/quota';
import { AdminDialog } from './admin-dialog';
import { call, problem, useData, usePortal } from './common';
import { NoticeEditor } from './notice';

type Editor = { policy: BureauIntake } | { bureau: string; notice: PortalNotice };
type IntakeChange = Pick<IntakePolicy, 'limit' | 'bureauLimit'> | Pick<IntakePolicy, 'requestsPaused'>;

function saveIntake({ bureau, version }: BureauIntake, changes: IntakeChange) {
  return call(bureau, '/admin/bureaus/' + encodeURIComponent(bureau) + '/policy', 'PUT', { version, ...changes });
}

function count(n: number | null) {
  return n === null ? '제한 없음' : n.toLocaleString('ko-KR') + '건';
}

function IntakeStatus({ policy }: { policy: BureauIntake }) {
  const full = policy.bureauLimit !== null && policy.bureauUsed >= policy.bureauLimit;
  return <span role="status" className="pp-status" data-state={policy.requestsPaused ? 'failed' : full ? 'pending' : 'complete'}>
    {policy.requestsPaused ? '접수 중지' : full ? '한도 도달' : '접수 중'}
  </span>;
}

function IntakeActions({ policy, edit }: { policy: BureauIntake; edit: (editor: Editor) => void }) {
  const { busy, run, refresh } = usePortal();
  const { bureau, requestsPaused: paused } = policy;
  function toggleIntake() {
    run(async () => {
      await saveIntake(policy, { requestsPaused: !paused });
      refresh();
    }, bureau + (paused ? ' 의뢰 접수 중지를 해제했습니다.' : ' 신규 의뢰 접수를 중지했습니다.'));
  }
  function openNotice() {
    run(async () => edit({ bureau, notice: await call<PortalNotice>(bureau, '/notice') }));
  }
  return <div className="pp-row" role="group" aria-label={bureau + ' 의뢰·공지 관리'}>
    <button disabled={busy} className="pp-small" aria-haspopup="dialog" onClick={() => edit({ policy })}>한도 수정</button>
    <button disabled={busy} className={'pp-small ' + (paused ? 'pp-primary' : 'pp-danger')} onClick={toggleIntake}>
      {paused ? '의뢰 재개' : '의뢰 중지'}
    </button>
    <button disabled={busy} className="pp-small pp-notice-action" aria-haspopup="dialog" onClick={openNotice}>
      <AppIcon name="notification" size={17} />{policy.noticePublished ? '공지 수정' : '공지 작성'}
    </button>
  </div>;
}

function LimitEditor({ policy, close }: { policy: BureauIntake; close: () => void }) {
  const { busy } = usePortal();
  const { bureau: target, bureauUsed: used } = policy;
  const [limit, setLimit] = useState(String(policy.limit));
  const [total, setTotal] = useState(String(policy.bureauLimit ?? ''));
  const bureauLimit = total === '' ? null : Number(total);
  const changed = Number(limit) !== policy.limit || bureauLimit !== policy.bureauLimit;
  return <AdminDialog title={target + ' 의뢰 한도 수정'} changed={changed} close={close}
    action={{
      label: '변경 저장', disabled: !changed,
      submit: () => saveIntake(policy, { limit: Number(limit), bureauLimit }),
      success: target + ' 의뢰 한도를 저장했습니다.',
    }}>
    <label>심사관별 의뢰 한도 (건)
      <input data-initial="" required disabled={busy} type="number" min={1} max={maxExaminerLimit} value={limit} onChange={e => setLimit(e.target.value)} />
    </label>
    <div>
      <label>심사국 전체 의뢰 한도 (건)
        <input disabled={busy} type="number" min={1} max={maxBureauLimit} value={total} aria-describedby="pp-limit-usage"
          placeholder="제한 없음" onChange={e => setTotal(e.target.value)} />
      </label>
      <small id="pp-limit-usage">누적 {count(used)}{bureauLimit !== null && ' · 잔여 ' + count(Math.max(0, bureauLimit - used))}</small>
    </div>
    {bureauLimit !== null && bureauLimit <= used &&
      <p className="pp-admin-warning" role="status">이 한도에서는 새 의뢰를 받을 수 없습니다.</p>}
  </AdminDialog>;
}

export function OperationControls({ bureau, all }: { bureau: string; all: boolean }) {
  const { revision, refresh } = usePortal();
  const [editing, edit] = useState<Editor>();
  const close = () => edit(undefined);
  const path = all ? '/admin/intake' : '/admin/intake?scope=current';
  const { data, error } = useData<{ items: BureauIntake[] }>(bureau, path, revision);
  if (error) return <div role="alert" className="pp-hint pp-alert">{problem(error)} <button onClick={refresh}>다시 시도</button></div>;
  if (!data) return <div className="pp-wait" role="status">불러오는 중</div>;
  return <>
    <div className="pp-admin-panel pp-intake pp-table">
      <table aria-label="의뢰·공지 관리">
        <thead><tr>
          <th scope="col">심사국</th><th scope="col">접수 상태</th>
          <th scope="col">심사관별 한도</th><th scope="col">심사국 누적 / 한도</th><th scope="col">관리</th>
        </tr></thead>
        <tbody>{data.items.map(row => <tr key={row.bureau}>
          <th scope="row">{row.bureau}</th>
          <td><IntakeStatus policy={row} /></td>
          <td data-label="심사관별 한도">{count(row.limit)}</td>
          <td data-label="심사국 누적 / 한도"><strong>{count(row.bureauUsed)}</strong> / {count(row.bureauLimit)}</td>
          <td><IntakeActions policy={row} edit={edit} /></td>
        </tr>)}</tbody>
      </table>
    </div>
    {editing && ('notice' in editing
      ? <NoticeEditor {...editing} close={close} />
      : <LimitEditor {...editing} close={close} />)}
  </>;
}
