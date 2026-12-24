import { useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { activePrompt, koreaDate, promptConflict, promptContentLimit, setPromptActive, type ModelPrompt } from '@/app/lib/portal/prompts';
import type { Policy } from '@/app/lib/portal/store';
import { AdminDialog } from './admin-dialog';
import { modelText, usePortal } from './common';

type Catalog = {
  target: string;
  policy: Policy;
  save: (prompts: ModelPrompt[]) => Promise<unknown>;
  filter: string;
  setFilter: (model: string) => void;
};
type Editor = { original?: ModelPrompt; copy?: ModelPrompt };

function ModelOptions({ policy }: { policy: Policy }) {
  return <>
    {policy.models.map(m => <option key={m} value={m}>{modelText(m)}</option>)}
    {policy.inactiveModels?.map(m => <option key={m} value={m}>{modelText(m)} (비활성)</option>)}
  </>;
}

function PromptEditor({ policy, target, filter, setFilter, save, original, copy, close }: Catalog & Editor & { close: () => void }) {
  const { busy } = usePortal();
  const initial: ModelPrompt = original ?? {
    model: copy?.model ?? (filter || policy.models[0]), version: '', modelVersion: copy?.modelVersion ?? '',
    description: copy?.description ?? '', content: copy?.content ?? '', effectiveDate: '',
  };
  const [draft, setDraft] = useState(initial);
  const changed = draft.model !== initial.model || draft.version !== initial.version ||
    draft.modelVersion !== initial.modelVersion || draft.description !== initial.description ||
    (draft.content ?? '') !== (initial.content ?? '');
  const prompts = policy.prompts ?? [];
  const active = original && activePrompt(prompts, original.model, koreaDate()) === original;
  const next = original ? prompts.map(p => p === original ? draft : p) : [draft, ...prompts];
  const issue = promptConflict(next);
  const title = original ? '프롬프트 수정' : copy ? '새 버전으로 복제' : '프롬프트 추가';

  function remove() {
    const remaining = prompts.filter(p => p !== original);
    return save(active && original ? setPromptActive(remaining, original, false) : remaining);
  }

  return <AdminDialog wide title={target + ' · ' + title} changed={changed} close={close}
    action={{
      label: original ? '변경 저장' : '프롬프트 등록',
      disabled: !changed || !draft.version.trim() || !draft.modelVersion.trim() || !!issue,
      submit: async () => {
        await save(next);
        if (filter && filter !== draft.model) setFilter(draft.model);
      },
      success: original ? '프롬프트를 수정했습니다.' : '프롬프트를 등록했습니다. 목록에서 활성화할 수 있습니다.',
    }}
    secondary={original ? {
      label: '프롬프트 삭제', danger: true, submit: remove, success: '프롬프트를 삭제했습니다.',
      confirm: modelText(original.model) + ' · ' + original.version + ' 프롬프트를 삭제할까요?' +
        (active ? ' 이 모델의 활성 프롬프트가 없어집니다.' : '') + ' 기존 의뢰는 유지됩니다.',
    } : undefined}>
    <div className="pp-prompt-fields">
      <label>프롬프트 버전
        <input data-initial="" required maxLength={80} disabled={busy} value={draft.version} placeholder="예) v1.0"
          onChange={e => setDraft({ ...draft, version: e.target.value })} />
      </label>
      <label>AI 모델
        <select required disabled={busy || !!original} value={draft.model} onChange={e => setDraft({ ...draft, model: e.target.value })}>
          <ModelOptions policy={policy} />
        </select>
      </label>
      <label>AI 모델 버전
        <input required maxLength={120} disabled={busy} value={draft.modelVersion} placeholder="예) GPT-5.2"
          onChange={e => setDraft({ ...draft, modelVersion: e.target.value })} />
      </label>
    </div>
    {issue && <p role="alert" className="pp-admin-warning">{issue}</p>}
    <label>설명
      <textarea rows={2} maxLength={1000} disabled={busy} value={draft.description}
        placeholder="용도나 이전 버전과 달라진 점을 입력하세요." onChange={e => setDraft({ ...draft, description: e.target.value })} />
    </label>
    <label><span className="pp-head">프롬프트 본문
      <small aria-hidden="true">{(draft.content?.length ?? 0).toLocaleString('ko-KR')} / {promptContentLimit.toLocaleString('ko-KR')}자</small>
    </span>
      <textarea className="pp-prompt-content" rows={8} spellCheck={false} maxLength={promptContentLimit}
        disabled={busy} value={draft.content ?? ''} onChange={e => setDraft({ ...draft, content: e.target.value })} />
    </label>
    <small>{original ? '변경 내용은 새 의뢰부터 적용됩니다.' : '등록 후 목록에서 활성화하면 새 의뢰부터 적용됩니다.'}</small>
  </AdminDialog>;
}

export function PromptVersions(props: Catalog) {
  const { busy, run, refresh } = usePortal();
  const { policy, filter, setFilter, save } = props;
  const [editing, edit] = useState<Editor>();
  const prompts = policy.prompts ?? [];
  const models = [...policy.models, ...(policy.inactiveModels ?? [])];
  const selected = models.includes(filter) ? filter : '';
  const rows = prompts.filter(p => !selected || p.model === selected);
  const today = koreaDate();
  const current = new Map(models.map(model => [model, activePrompt(prompts, model, today)]));

  function toggle(prompt: ModelPrompt, active: boolean) {
    run(async () => {
      await save(setPromptActive(prompts, prompt, active));
      refresh();
    }, modelText(prompt.model) + ' · ' + prompt.version + ' 프롬프트를 ' + (active ? '활성화' : '비활성화') + '했습니다.');
  }

  return <section className="pp-prompts" aria-labelledby="pp-prompts-title">
    <header className="pp-head">
      <h2 id="pp-prompts-title">프롬프트 목록 <small>{rows.length}개</small></h2>
      <div className="pp-row">
        <select aria-label="AI 모델 필터" disabled={busy} value={selected} onChange={e => setFilter(e.target.value)}>
          <option value="">전체 AI 모델</option>
          <ModelOptions policy={policy} />
        </select>
        <button className="pp-primary" disabled={busy} aria-haspopup="dialog" onClick={() => edit({})}>
          <AppIcon name="plus" size={19} />프롬프트 추가
        </button>
      </div>
    </header>
    <p>모델마다 한 버전만 활성화할 수 있습니다. 다른 버전을 활성화하면 기존 버전은 비활성화됩니다.</p>
    <div className="pp-admin-panel">
      <table aria-labelledby="pp-prompts-title">
        <thead><tr>
          <th scope="col">프롬프트 버전</th><th scope="col">AI 모델</th><th scope="col">AI 모델 버전</th>
          <th scope="col">설명</th><th scope="col">상태</th><th scope="col">관리</th>
        </tr></thead>
        <tbody>{rows.map(p => {
          const applied = current.get(p.model);
          const active = p === applied;
          const scheduled = !p.disabled && !applied?.selected && p.effectiveDate > today;
          return <tr key={p.model + '/' + p.version}>
            <th scope="row">{p.version}</th>
            <td data-label="AI 모델">{modelText(p.model)}
              {!policy.models.includes(p.model) && <small>모델 비활성</small>}
            </td>
            <td data-label="AI 모델 버전">{p.modelVersion}</td>
            <td><span className="pp-prompt-desc">{p.description || '—'}</span></td>
            <td>
              <span className="pp-admin-badge" data-role={active ? 'active' : scheduled ? 'scheduled' : 'inactive'}>
                {active ? '활성' : scheduled ? '적용 예정' : '비활성'}
              </span>
              {scheduled && <small>{p.effectiveDate}</small>}
            </td>
            <td><div className="pp-row" role="group" aria-label={modelText(p.model) + ' ' + p.version + ' 관리'}>
              <button className="pp-small" disabled={busy} aria-haspopup="dialog" onClick={() => edit({ original: p })}>수정</button>
              <button className="pp-small" disabled={busy} aria-haspopup="dialog" onClick={() => edit({ copy: p })}>복제</button>
              <button className={'pp-small ' + (active ? 'pp-danger' : 'pp-activate')} disabled={busy}
                onClick={() => toggle(p, !active)}>{active ? '비활성화' : '활성화'}</button>
            </div></td>
          </tr>;
        })}</tbody>
      </table>
      {!rows.length && <p className="pp-admin-none">{selected ? modelText(selected) + '에 ' : ''}등록된 프롬프트가 없습니다.</p>}
    </div>
    {editing && <PromptEditor {...props} filter={selected} {...editing} close={() => edit(undefined)} />}
  </section>;
}
