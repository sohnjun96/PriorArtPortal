import { useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import type { PortalNotice } from '@/app/lib/portal/notice';
import { maxBureauLimit, maxExaminerLimit, type BureauIntake, type IntakePolicy } from '@/app/lib/portal/quota';
import { AdminDialog } from './admin-dialog';
import { call, problem, useData, usePortal } from './common';
import { NoticeEditor } from './notice';

type Editor = { policy: BureauIntake } | { bureau: string; notice: PortalNotice };

function saveIntake({ bureau, version }: BureauIntake, changes: IntakePolicy) {
  return call(bureau, '/admin/bureaus/' + encodeURIComponent(bureau) + '/policy', 'PUT', { version, ...changes });
}

function count(n: number | null) {
  return n === null ? '제한 없음' : n.toLocaleString('ko-KR') + '건';
}

function IntakeStatus({ items }: { items: BureauIntake[] }) {
  const restricted = items.filter(row => row.requestsPaused || (row.bureauLimit !== null && row.bureauUsed >= row.bureauLimit));
  if (!restricted.length) return null;
  const paused = restricted.some(row => row.requestsPaused);
  return <span role="status" className="pp-status" data-state={paused ? 'failed' : 'pending'}>
    {items.length > 1 ? '접수 제한 ' + restricted.length + '곳' : paused ? '접수 중지' : '월 한도 도달'}
  </span>;
}

function LimitValue({ items, field }: { items: BureauIntake[]; field: 'limit' | 'bureauLimit' }) {
  if (!items.length) return <dd>—</dd>;
  const value = items[0][field];
  if (items.some(row => row[field] !== value)) return <dd className="pp-limit-text">국별 상이</dd>;
  if (value === null) return <dd className="pp-limit-text">제한 없음</dd>;
  return <dd className={value >= 100_000 ? 'pp-limit-long' : undefined}>{value.toLocaleString('ko-KR')}<span>건</span></dd>;
}

function IntakeActions({ policy, edit }: { policy: BureauIntake; edit: (editor: Editor) => void }) {
  const { busy, run } = usePortal();
  const { bureau } = policy;
  function openNotice() {
    run(async () => edit({ bureau, notice: await call<PortalNotice>(bureau, '/notice') }));
  }
  return <div className="pp-intake-actions" role="group" aria-label={bureau + ' 의뢰·공지 관리'}>
    <button type="button" disabled={busy} className="pp-small" aria-haspopup="dialog" onClick={() => edit({ policy })}>
      <AppIcon name="edit2" size={18} />한도 수정
    </button>
    <button type="button" disabled={busy} className="pp-small" aria-haspopup="dialog" onClick={openNotice}>
      <AppIcon name="bell" size={18} />{policy.noticePublished ? '공지 수정' : '공지 작성'}
    </button>
  </div>;
}

function LimitEditor({ policy, used, close }: { policy: BureauIntake; used: number; close: () => void }) {
  const { busy } = usePortal();
  const { bureau: target } = policy;
  const [limit, setLimit] = useState(String(policy.limit));
  const [total, setTotal] = useState(String(policy.bureauLimit ?? ''));
  const [paused, setPaused] = useState(policy.requestsPaused);
  const bureauLimit = total === '' ? null : Number(total);
  const changed = Number(limit) !== policy.limit || bureauLimit !== policy.bureauLimit || paused !== policy.requestsPaused;
  return <AdminDialog title={target + ' 월 의뢰 한도 수정'} changed={changed} close={close}
    action={{
      label: '변경 저장', disabled: !changed,
      submit: () => saveIntake(policy, { limit: Number(limit), bureauLimit, requestsPaused: paused }),
      success: target + ' 의뢰 설정을 저장했습니다.',
    }}>
    <p>매월 1일 0시(한국 시간)에 사용 건수가 초기화됩니다. 설정한 한도는 매달 적용됩니다.</p>
    <label>심사관 1인당 월 한도 (건)
      <input data-initial="" required disabled={busy} type="number" min={1} max={maxExaminerLimit} value={limit} onChange={e => setLimit(e.target.value)} />
    </label>
    <div>
      <label>심사국 전체 월 한도 (건)
        <input disabled={busy} type="number" min={1} max={maxBureauLimit} value={total} aria-describedby="pp-limit-usage"
          placeholder="제한 없음" onChange={e => setTotal(e.target.value)} />
      </label>
      <small id="pp-limit-usage">이번 달 접수 {count(used)}{bureauLimit !== null && ' · 잔여 ' + count(Math.max(0, bureauLimit - used))}</small>
    </div>
    {bureauLimit !== null && bureauLimit <= used &&
      <p className="pp-admin-warning" role="status">이 한도에서는 이번 달에 새 의뢰를 받을 수 없습니다.</p>}
    <fieldset disabled={busy}>
      <legend>접수 상태</legend>
      <div className="pp-admin-roles">
        <button type="button" aria-pressed={!paused} onClick={() => setPaused(false)}>
          {policy.requestsPaused ? '의뢰 재개' : '의뢰 접수'}
        </button>
        <button type="button" className="pp-intake-pause" aria-pressed={paused} onClick={() => setPaused(true)}>의뢰 중지</button>
      </div>
    </fieldset>
  </AdminDialog>;
}

export function OperationControls({ bureau, all }: { bureau: string; all: boolean }) {
  const { revision, refresh, busy } = usePortal();
  const [expanded, setExpanded] = useState(false);
  const [editing, edit] = useState<Editor>();
  const close = () => edit(undefined);
  const path = all ? '/admin/intake' : '/admin/intake?scope=current';
  const { data, error } = useData<{ items: BureauIntake[] }>(bureau, path, revision);
  if (error) return <div role="alert" className="pp-intake-error pp-hint pp-alert">{problem(error)} <button onClick={refresh}>다시 시도</button></div>;
  const items = data?.items ?? [];
  return <>
    <dl className="pp-stat-limits" aria-label="월 의뢰 한도" aria-busy={!data}>
      <div>
        <dt><AppIcon name="user" filled />심사관 월 한도</dt>
        <LimitValue items={items} field="limit" />
      </div>
      <div>
        <dt><AppIcon name="building" filled />심사국 월 한도</dt>
        <LimitValue items={items} field="bureauLimit" />
      </div>
    </dl>
    <div className="pp-intake-tools">
      <IntakeStatus items={items} />
      {all ? <button type="button" className="pp-small" disabled={!data || busy}
        aria-expanded={expanded} aria-controls="pp-intake-bureaus" onClick={() => setExpanded(!expanded)}>
        심사국별 관리<AppIcon name="arrow-down2" size={17} />
      </button> : items[0] && <IntakeActions policy={items[0]} edit={edit} />}
    </div>
    {all && <ul id="pp-intake-bureaus" className="pp-intake-bureaus" aria-label="심사국별 관리" hidden={!expanded}>
      {expanded && items.map(row => <li key={row.bureau}>
        <div className="pp-row"><strong>{row.bureau}</strong><IntakeStatus items={[row]} /></div>
        <span>심사관 월 한도 <b>{count(row.limit)}</b></span>
        <span>심사국 월 한도 <b>{count(row.bureauLimit)}</b></span>
        <IntakeActions policy={row} edit={edit} />
      </li>)}
    </ul>}
    {editing && ('notice' in editing
      ? <NoticeEditor {...editing} close={close} />
      : <LimitEditor policy={editing.policy} close={close}
          used={items.find(row => row.bureau === editing.policy.bureau)?.bureauUsed ?? editing.policy.bureauUsed} />)}
  </>;
}
