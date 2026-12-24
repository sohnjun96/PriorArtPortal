import { Fragment, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { SAMPLE_BUREAU } from '@/app/lib/bureaus';
import ApplicationNumberForm from './application-number';
import { compareClaims, originalVersion, previousVersion, type Version } from './claim-comparison';
import { call, Heading, numberText, timeText, usePortal } from './common';
import type { Lookup } from './types';

function versionName(set: Version) {
  return set.versionLabel.split(' · ')[0];
}

function ClaimComparison({ original, previous, revision, selected }: {
  original: Version; previous: Version; revision: Version; selected: Version;
}) {
  const paired = original !== revision;
  const rows = useMemo(() => compareClaims(original, revision, previous), [original, revision, previous]);
  const changed = rows.some(row => row.before !== row.after);
  return <div className="pp-compare">
    {paired && revision.source === 'amendment' && <div className="pp-compare-key">
      {previous === original ? '최초 청구범위' : versionName(previous)} 대비
      {changed ? <><span>삭제된 부분</span><span>추가된 부분</span></> : ' 변경 없음'}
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
      <tbody>{rows.map(({ number, originalText, before, after, parts }) =>
        <tr key={number}>
          <td>
            <strong>제{number}항</strong>
            {originalText ?? <small>최초본에 없음</small>}
          </td>
          {paired && <td>
            <strong>제{number}항</strong>
            {before === undefined && after === undefined
              ? <small>{revision.source === 'amendment' ? '이전 보정에서 삭제' : '공개공보에 없음'}</small>
              : parts.map((part, i) => part.removed ? <del key={i}>{part.value}</del>
                : part.added ? <ins key={i}>{part.value}</ins> : part.value)}
          </td>}
        </tr>)}</tbody>
    </table>
  </div>;
}

function VersionDialog({ sets, current, close, apply }: {
  sets: Version[]; current: Version; close: () => void; apply: (set: Version) => void;
}) {
  const original = originalVersion(sets) ?? current;
  const [selected, select] = useState(current);
  // Keep the comparison visible when the original is selected.
  const [revision, compare] = useState(current === original ? sets.find(s => s !== original) ?? original : current);
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    tabs.current?.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus();
    return () => node.close();
  }, []);

  function choose(set: Version) {
    select(set);
    if (set !== original) compare(set);
  }

  return <dialog className="pp-work-dialog pp-version-form" ref={dialog} aria-labelledby={id + '-title'} onCancel={close}>
    <header className="pp-head">
      <h2 id={id + '-title'}>청구범위 선택</h2>
      <button type="button" aria-label="닫기" onClick={close}><AppIcon name="x" size={22} /></button>
    </header>
    <div className="pp-claim-tabs">
      <div ref={tabs} role="tablist" aria-label="청구범위 버전">
        {sets.map((set, i) => <button type="button" key={set.claimSetId} role="tab" id={id + i}
          aria-controls={id} aria-selected={selected === set} tabIndex={selected === set ? 0 : -1}
          onClick={() => choose(set)} onKeyDown={event => {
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
      <ClaimComparison original={original} previous={previousVersion(sets, revision, original)} revision={revision} selected={selected} />
    </div>
    <footer>
      <strong aria-live="polite">{versionName(selected)} · 전체 {selected.claims.length}항</strong>
      <button type="button" onClick={close}>취소</button>
      <button type="button" className="pp-primary" onClick={() => apply(selected)}>선택 완료</button>
    </footer>
  </dialog>;
}

function ApplicationInfo({ lookup }: { lookup: Lookup }) {
  const { bureau } = usePortal();
  return <section className="pp-application-info">
    <div className="pp-row">
      <h2>{lookup.title}</h2>
      <span>{numberText(lookup.applicationNumber)}</span>
    </div>
    <dl>
      <div><dt>출원일</dt><dd>{lookup.applicationDate}</dd></div>
      <div><dt>공개번호</dt><dd>{numberText(lookup.publicationNumber)}</dd></div>
      <div><dt>공개일</dt><dd>{lookup.publicationDate}</dd></div>
      <div><dt>CPC</dt><dd>{lookup.cpc.join(', ') || '미확인'}</dd></div>
      {lookup.priorities?.map((priority, i) =>
        <div key={i}><dt>우선권 주장</dt><dd>{[priority.country, priority.number, priority.date].filter(Boolean).join(' · ')}</dd></div>)}
    </dl>
    {lookup.history.length > 0 && <details>
      <summary>행정처리 이력 ({lookup.history.length})</summary>
      <dl>{lookup.history.map((event, i) =>
        <Fragment key={i}><dt>{event.date}</dt><dd>{event.title}</dd></Fragment>)}</dl>
    </details>}
    {bureau !== SAMPLE_BUREAU && lookup.warnings.map((warning, i) => <div className="pp-hint" key={i}>{warning}</div>)}
  </section>;
}

function RequestSettings({ lookup, onCreated }: { lookup: Lookup; onCreated: () => void }) {
  const { bureau, busy, run } = usePortal();
  const [selected, select] = useState(lookup.claimSets[0]);
  const [date, setDate] = useState(lookup.applicationDate);
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState('');
  const [token, resetToken] = useState(() => crypto.randomUUID());

  function clearSubmission() {
    setError('');
    resetToken(crypto.randomUUID());
  }

  if (!selected) return <p>원문을 확인한 청구범위가 없어 의뢰할 수 없습니다.</p>;
  return <>
    <form className="pp-request-settings" onSubmit={event => {
      event.preventDefault();
      setError('');
      run(async () => {
        await call(bureau, '/requests', 'POST', {
          lookupId: lookup.lookupId, claimSetId: selected.claimSetId, searchReferenceDate: date,
        }, token);
        onCreated();
      }, '조사 의뢰를 접수했습니다.', setError);
    }}>
      <div className="pp-request-inputs">
        <div>
          <strong>조사할 청구범위</strong>
          <button type="button" className="pp-version-choice" aria-haspopup="dialog" disabled={busy} onClick={() => setChoosing(true)}>
            <span>{versionName(selected)} <small>{selected.sourceDate} · 전체 {selected.claims.length}항</small></span>
            <span>청구범위 선택 <span className="pp-chevron pp-chevron-right" aria-hidden="true" /></span>
          </button>
        </div>
        <label>검색 기준일
          <input type="date" name="searchReferenceDate" required value={date} disabled={busy}
            onChange={e => { setDate(e.target.value); clearSubmission(); }} />
        </label>
      </div>
      {error && <div role="alert" className="pp-alert pp-hint">{error}</div>}
      <footer className="pp-head">
        <small className="pp-expiry" title={timeText(lookup.expiresAt)}><AppIcon name="clock-circle" size={16} />
          조회 만료 {new Date(lookup.expiresAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' })}
        </small>
        <button className="pp-primary" disabled={busy || !date}>{busy ? '접수 중' : '의뢰하기'}</button>
      </footer>
    </form>
    {choosing && <VersionDialog sets={lookup.claimSets} current={selected} close={() => setChoosing(false)} apply={set => {
      if (set !== selected) { select(set); clearSubmission(); }
      setChoosing(false);
    }} />}
  </>;
}

export default function NewRequest({ close, onCreated }: { close: () => void; onCreated: () => void }) {
  const { bureau, run, busy } = usePortal();
  const [lookup, setLookup] = useState<Lookup>();
  const [error, setError] = useState('');
  return <>
    <Heading title="새 의뢰">
      <button type="button" disabled={busy} onClick={close}><AppIcon name="arrow-left" />내 의뢰로 돌아가기</button>
    </Heading>
    <div className="pp-card pp-lookup">
      <ApplicationNumberForm loading={busy && !lookup} onEdit={() => { setError(''); setLookup(undefined); }}
        onLookup={applicationNumber => run(async () => {
          setLookup(await call<Lookup>(bureau, '/applications/lookup', 'POST', { applicationNumber }));
        }, undefined, setError)} />
      {error && <div role="alert" className="pp-alert pp-hint">{error}</div>}
    </div>
    {lookup && <div className="pp-card">
      <ApplicationInfo lookup={lookup} />
      <RequestSettings key={lookup.lookupId} lookup={lookup} onCreated={onCreated} />
    </div>}
  </>;
}
