import { useEffect, useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { activePrompt, koreaDate, promptConflict, promptContentLimit, type ModelPrompt } from '@/app/lib/portal/prompts';
import type { Policy } from '@/app/lib/portal/store';
import { usePortal } from './common';

export function historyFor(policy: Policy, model?: string) {
  return (policy.prompts ?? []).filter(p => p.model === model).sort((a, b) =>
    b.effectiveDate.localeCompare(a.effectiveDate) || b.version.localeCompare(a.version, 'ko', { numeric: true }));
}

function blank(model: string, entries: ModelPrompt[]): ModelPrompt {
  return { model, version: '', modelVersion: entries[0]?.modelVersion ?? '', description: '', effectiveDate: entries.length ? '' : koreaDate() };
}

export function PromptVersions({ model, policy, save }: {
  model: string; policy: Policy; save: (next: Policy) => Promise<Policy>;
}) {
  const { busy, run, discard, setDirty } = usePortal();
  const [catalog, setCatalog] = useState(policy);
  const entries = historyFor(catalog, model);
  const today = koreaDate();
  const current = activePrompt(entries, model, today);
  const first = current ?? entries[0];
  const [original, setOriginal] = useState<ModelPrompt | undefined>(first);
  const [draft, setDraft] = useState(() => first ?? blank(model, entries));
  const [removing, setRemoving] = useState(false);
  const versionField = useRef<HTMLInputElement>(null);
  const changed = JSON.stringify(original ?? blank(model, entries)) !== JSON.stringify(draft);
  const remaining = (catalog.prompts ?? []).filter(p => p !== original);
  const issue = promptConflict([...remaining, draft]);
  const invalid = !changed || !draft.version.trim() || !draft.modelVersion.trim() || !!issue;
  const fallback = activePrompt(remaining, model, today);

  useEffect(() => {
    setDirty(changed);
    return () => setDirty(false);
  }, [changed, setDirty]);

  function open(item?: ModelPrompt, copy = false) {
    if (!discard()) return;
    const next = blank(model, entries);
    setRemoving(false);
    setOriginal(item);
    setDraft(item ?? (copy ? { ...next, modelVersion: draft.modelVersion, description: draft.description, content: draft.content } : next));
    if (!item) versionField.current?.focus();
  }

  function persist(remove = false) {
    if (busy || (remove ? !original || !removing : invalid)) return;
    const prompts = remove ? remaining : [...remaining, draft];
    run(async () => {
      const saved = await save({ ...catalog, prompts });
      const history = historyFor(saved, model);
      const entry = remove ? activePrompt(history, model, koreaDate()) ?? history[0] : history.find(p => p.version === draft.version.trim());
      setDirty(false);
      setCatalog(saved);
      setOriginal(entry);
      setDraft(entry ?? blank(model, history));
      setRemoving(false);
    }, remove ? '버전을 삭제했습니다.' : '프롬프트 버전을 저장했습니다.');
  }

  return <div className="pp-versions">
    <section className="pp-admin-panel pp-version-list" aria-label="프롬프트 버전 목록">
      <header className="pp-head">
        <h2>버전 <small>{entries.length}개</small></h2>
        <button type="button" className="pp-small" disabled={busy || !original || removing} onClick={() => open()}>
          <AppIcon name="plus" size={17} />버전 추가
        </button>
      </header>
      <div className="pp-version-choices">
        {!original && <div className="pp-version-new">새 버전</div>}
        {entries.map(p => <button key={p.version} type="button" aria-pressed={p === original}
          disabled={busy || removing} onClick={() => { if (p !== original) open(p); }}>
          <span className="pp-head">
            <strong>{p.version}</strong>
            {p === current ? <span className="pp-admin-badge" data-role="active">{p.selected ? '직접 선택' : '자동 적용'}</span>
              : !current?.selected && p.effectiveDate > today && <span className="pp-admin-badge">예정</span>}
          </span>
          <small>{p.modelVersion}{p.effectiveDate && ' · ' + p.effectiveDate}</small>
        </button>)}
      </div>
    </section>
    <form className="pp-admin-panel pp-version-editor" aria-label="프롬프트 편집" aria-busy={busy}
      onSubmit={event => { event.preventDefault(); if (!removing) persist(); }}>
      <header className="pp-head">
        <h2>{original ? '버전 수정' : '새 버전'}</h2>
        {original && <button className="pp-small" type="button" disabled={busy || removing || changed}
          onClick={() => open(undefined, true)}>새 버전으로 복제</button>}
      </header>
      <fieldset disabled={busy || removing}>
        <div className="pp-version-fields">
          <label>프롬프트 버전
            <input required maxLength={80} ref={versionField} placeholder="예) v1.0" value={draft.version}
              onChange={e => setDraft({ ...draft, version: e.target.value })} />
          </label>
          <label>모델 버전
            <input required maxLength={120} value={draft.modelVersion} placeholder="예) GPT-5.2"
              onChange={e => setDraft({ ...draft, modelVersion: e.target.value })} />
          </label>
          <label><span>자동 적용일 <small>선택</small></span>
            <input type="date" value={draft.effectiveDate} max="9999-12-31"
              onChange={e => setDraft({ ...draft, effectiveDate: e.target.value })} />
          </label>
        </div>
        <label>설명
          <textarea rows={2} maxLength={1000} value={draft.description}
            onChange={e => setDraft({ ...draft, description: e.target.value })} />
        </label>
        <label><span className="pp-head">프롬프트 본문 <small aria-hidden="true">{(draft.content?.length ?? 0).toLocaleString('ko-KR')} / {promptContentLimit.toLocaleString('ko-KR')}자</small></span>
          <textarea className="pp-version-content" rows={9} spellCheck={false} maxLength={promptContentLimit}
            value={draft.content ?? ''} onChange={e => setDraft({ ...draft, content: e.target.value })} />
        </label>
      </fieldset>
      {removing && original ? <footer className="pp-admin-actions">
        <p role="alert">{original.version} 버전을 삭제할까요?{original === current &&
          (fallback ? ' 새 의뢰에는 ' + fallback.version + ' 버전이 적용됩니다.' : ' 새 의뢰에는 프롬프트가 적용되지 않습니다.')}</p>
        <button type="button" disabled={busy} onClick={() => setRemoving(false)}>취소</button>
        <button type="button" className="pp-admin-danger" disabled={busy} onClick={() => persist(true)}>삭제 확정</button>
      </footer> : <footer className="pp-admin-actions">
        {issue && <div role="alert" className="pp-admin-warning">{issue}</div>}
        {original && <button type="button" className="pp-small pp-danger" disabled={busy || changed}
          onClick={() => setRemoving(true)}>버전 삭제</button>}
        <button type="button" disabled={busy || (!changed && (!entries.length || !!original))} onClick={() => open(original ?? first)}>취소</button>
        <button type="submit" className="pp-primary" disabled={busy || invalid}>버전 저장</button>
      </footer>}
    </form>
  </div>;
}
