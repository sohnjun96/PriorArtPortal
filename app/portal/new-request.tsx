import { Fragment, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { SAMPLE_BUREAU } from '@/app/lib/bureaus';
import ApplicationNumberForm from './application-number';
import { compareClaims, originalVersion, type Version } from './claim-comparison';
import { call, numberText, timeText, usePortal } from './common';
import type { Lookup } from './types';

function versionName(set: Version) {
  return set.versionLabel.split(' · ')[0];
}

function ClaimComparison({ original, revision, selected }: {
  original: Version; revision: Version; selected: Version;
}) {
  const paired = original !== revision;
  const rows = useMemo(() => compareClaims(original, revision), [original, revision]);
  const changed = rows.some(row => row.before !== row.after);
  return <div className="pp-compare">
    {paired && <div className="pp-compare-key">
      {changed ? <><span>삭제된 부분</span><span>추가된 부분</span></> : '최초 청구범위와 같습니다.'}
    </div>}
    <table>
      <thead><tr>
        {(paired ? [original, revision] : [original]).map(set =>
          <th key={set.claimSetId} scope="col">
            {paired && set === original ? '최초 청구범위' : versionName(set)}
            <small>{set.claims.length}항</small>
            {set === selected && <span>의뢰 대상</span>}
          </th>)}
      </tr></thead>
      <tbody>{rows.map(({ number, before, after, parts }) =>
        <tr key={number}>
          <td>
            <strong>제{number}항</strong>
            {before === undefined ? <small>최초본에 없음</small> : parts.map((part, i) =>
              part.added ? null : part.removed ? <del key={i}>{part.value}</del> : part.value)}
          </td>
          {paired && <td>
            <strong>제{number}항</strong>
            {after === undefined ? <small>삭제된 청구항</small> : parts.map((part, i) =>
              part.removed ? null : part.added ? <ins key={i}>{part.value}</ins> : part.value)}
          </td>}
        </tr>)}</tbody>
    </table>
  </div>;
}

function VersionForm({ lookup, onCreated }: { lookup: Lookup; onCreated: () => void }) {
  const { bureau, busy, run } = usePortal();
  const sets = lookup.claimSets;
  const original = originalVersion(sets);
  const [selected, select] = useState(sets[0]);
  // Keep the last comparison visible even when choosing the original for submission.
  const [revision, compare] = useState(sets.find(set => set !== original) ?? original);
  const [error, setError] = useState('');
  const [token, resetToken] = useState(() => crypto.randomUUID());
  const id = useId();
  const tabs = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    tabs.current?.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus({ preventScroll: true });
  }, []);
  if (!original || !revision || !selected) return <p>원문을 확인한 청구범위가 없어 의뢰할 수 없습니다.</p>;

  function choose(set: Version) {
    if (selected === set || busy) return;
    select(set);
    if (set !== original) compare(set);
    setError('');
    resetToken(crypto.randomUUID());
  }

  return <form className="pp-version-form" onSubmit={event => {
    event.preventDefault();
    setError('');
    run(async () => {
      await call(bureau, '/requests', 'POST', { lookupId: lookup.lookupId, claimSetId: selected.claimSetId }, token);
      onCreated();
    }, '조사 의뢰를 접수했습니다.', setError);
  }}>
    <div className="pp-claim-tabs">
      <h3>청구범위 선택</h3>
      <div ref={tabs} role="tablist" aria-label="청구범위 버전">
        {sets.map((set, i) => <button type="button" key={set.claimSetId} role="tab" id={id + i}
          aria-controls={id} aria-selected={selected === set} tabIndex={selected === set ? 0 : -1}
          disabled={busy} onClick={() => choose(set)} onKeyDown={event => {
            const next = { ArrowRight: (i + 1) % sets.length, ArrowLeft: (i + sets.length - 1) % sets.length,
              Home: 0, End: sets.length - 1 }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            choose(sets[next]);
            (tabs.current?.children[next] as HTMLButtonElement)?.focus();
          }}>
          {set === original && sets.length > 1 && set.source === 'publication' ? '최초 (공개공보)' : versionName(set)}
          <small>{set.sourceDate}</small>
        </button>)}
      </div>
    </div>
    <div role="tabpanel" tabIndex={0} id={id} aria-labelledby={id + sets.indexOf(selected)}>
      <ClaimComparison original={original} revision={revision} selected={selected} />
    </div>
    <footer>
      {error && <div role="alert" className="pp-alert pp-hint">{error}</div>}
      <small className="pp-expiry" title={timeText(lookup.expiresAt)}><AppIcon name="clock-circle" size={16} />
        조회 만료 {new Date(lookup.expiresAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' })}
      </small>
      <strong aria-live="polite">{versionName(selected)} · 전체 {selected.claims.length}항</strong>
      <button className="pp-primary" disabled={busy}>{busy ? '접수 중' : '의뢰하기'}</button>
    </footer>
  </form>;
}

function ApplicationInfo({ lookup, back }: { lookup: Lookup; back: () => void }) {
  const { bureau, busy } = usePortal();
  const history = useRef<HTMLDialogElement>(null);
  return <section className="pp-application-info">
    <div className="pp-row">
      <h3>{lookup.title}</h3>
      <span>{numberText(lookup.applicationNumber)}</span>
      <button type="button" className="pp-small" disabled={busy} onClick={back}>번호 변경</button>
      {lookup.history.length > 0 && <>
        <button type="button" className="pp-small" aria-haspopup="dialog" disabled={busy}
          onClick={() => history.current?.showModal()}>행정처리 이력 ({lookup.history.length})</button>
        <dialog className="pp-work-dialog pp-work-request" aria-label="행정처리 이력" ref={history}>
          <div className="pp-head">
            <h2>행정처리 이력</h2>
            <button type="button" aria-label="닫기" onClick={() => history.current?.close()}><AppIcon name="x" /></button>
          </div>
          <dl>{lookup.history.map((event, i) =>
            <Fragment key={i}><dt>{event.date}</dt><dd>{event.title}</dd></Fragment>)}</dl>
        </dialog>
      </>}
    </div>
    <dl>
      <div><dt>출원일(검색 기준일)</dt><dd>{lookup.applicationDate}</dd></div>
      <div><dt>공개번호</dt><dd>{numberText(lookup.publicationNumber)}</dd></div>
      <div><dt>공개일</dt><dd>{lookup.publicationDate}</dd></div>
      <div><dt>CPC</dt><dd>{lookup.cpc.join(', ') || '미확인'}</dd></div>
      {lookup.priorities?.map((priority, i) =>
        <div key={i}><dt>우선권 주장</dt><dd>{[priority.country, priority.number, priority.date].filter(Boolean).join(' · ')}</dd></div>)}
    </dl>
    {bureau !== SAMPLE_BUREAU && lookup.warnings.map((warning, i) => <div className="pp-hint" key={i}>{warning}</div>)}
  </section>;
}

export default function NewRequest({ close, onCreated }: { close: () => void; onCreated: () => void }) {
  const { bureau, run, busy } = usePortal();
  const dialog = useRef<HTMLDialogElement>(null);
  const [lookup, setLookup] = useState<Lookup>();
  const [number, setNumber] = useState<string>();
  const [error, setError] = useState('');
  const label = useId();
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  return <dialog className="pp-work-dialog pp-new-request" ref={dialog} aria-labelledby={label} data-loaded={!!lookup}
    onCancel={event => {
      if (event.currentTarget !== event.target) return;
      if (busy) event.preventDefault();
      else close();
    }}>
    <header className="pp-head">
      <h2 id={label}>새 의뢰</h2>
      <button type="button" aria-label="닫기" disabled={busy} onClick={close}><AppIcon name="x" size={22} /></button>
    </header>
    {lookup ? <>
      <ApplicationInfo lookup={lookup} back={() => setLookup(undefined)} />
      <VersionForm lookup={lookup} onCreated={onCreated} />
    </> : <div className="pp-lookup">
      {bureau === SAMPLE_BUREAU && <aside className="pp-sample"><AppIcon name="info-circle" size={17} />실제 업무 자료와 개인정보를 입력하지 마세요.</aside>}
      <ApplicationNumberForm initialNumber={number} onEdit={() => setError('')} onLookup={applicationNumber => run(async () => {
        setNumber(applicationNumber);
        setLookup(await call<Lookup>(bureau, '/applications/lookup', 'POST', { applicationNumber }));
      }, undefined, setError)} />
      {error && <div role="alert" className="pp-alert pp-hint">{error}</div>}
    </div>}
  </dialog>;
}
