import { useState } from 'react';
import type { BureauModels } from '@/app/lib/portal/model-status';
import { ApiError, call, modelText, problem, useData, usePortal } from './common';
import './model-overview.css';

type Model = BureauModels['models'][number];
type Toggle = (active: boolean, promptVersion?: string) => void;

function PromptActions({ model, label, disabled, toggle }: {
  model: Model; label: string; disabled: boolean; toggle: Toggle;
}) {
  const current = model.prompts.find(p => p.active);
  const [choice, choose] = useState(current?.version ?? model.prompts[0]?.version);
  if (!model.prompts.length) return <td className="pp-model-unset" colSpan={2}>프롬프트 미등록</td>;
  const turnOff = choice === current?.version;
  const action = turnOff ? '비활성화' : '활성화';
  return <>
    <td className="pp-model-current">
      {current ? <>
        <strong>{current.version}</strong>
        <small>{current.modelVersion}</small>
        {!model.active && <small>모델 비활성 · 선택 유지</small>}
      </> : <span>활성 버전 없음</span>}
    </td>
    <td>
      <div className="pp-prompt-actions" role="group" aria-label={label + ' 프롬프트 관리'}>
        {model.prompts.length > 1 && <select aria-label={label + ' 프롬프트 버전'} value={choice}
          disabled={disabled} onChange={e => choose(e.target.value)}>
          {model.prompts.map(p => <option key={p.version} value={p.version}>
            {p.version} · {p.modelVersion}{p.active ? ' (활성)' : ''}
          </option>)}
        </select>}
        {!current && model.prompts.length === 1 && <span>{choice} · {model.prompts[0].modelVersion}</span>}
        <button className={'pp-small ' + (turnOff ? 'pp-danger' : 'pp-activate')} disabled={disabled}
          aria-label={label + ' ' + choice + ' 프롬프트 ' + action} onClick={() => toggle(!turnOff, choice)}>{action}</button>
      </div>
    </td>
  </>;
}

function BureauRows({ row, disabled }: { row: BureauModels; disabled: boolean }) {
  const { run, refresh } = usePortal();
  const { bureau, version, models } = row;
  const enabled = models.filter(m => m.active).length;
  // Keep the rows in place when a model moves between the active and inactive lists.
  const ordered = [...models].sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
  return <tbody>
    {ordered.map((model, index) => {
      const name = modelText(model.name);
      const label = bureau + ' ' + name;
      const reason = model.active && enabled === 1 ? '최소 1개 유지'
        : !model.active && enabled === 8 ? '최대 8개 활성' : '';
      const toggle: Toggle = (active, promptVersion) => {
        const item = promptVersion ? promptVersion + ' 프롬프트' : '모델';
        run(async () => {
          try {
            await call(bureau, '/admin/bureaus/' + encodeURIComponent(bureau) + '/model-status', 'PUT',
              { version, model: model.name, active, promptVersion });
          } catch (error) {
            if (error instanceof ApiError && error.status === 409) refresh();
            throw error;
          }
          refresh();
        }, label + ' ' + item + (active ? ' 활성화 완료' : ' 비활성화 완료'));
      };
      return <tr key={model.name}>
        {index === 0 && <th scope="rowgroup" rowSpan={models.length}>
          {bureau}<small>활성 {enabled} / {models.length}</small>
        </th>}
        <th scope="row">{name}</th>
        <td className="pp-model-state">
          <button type="button" role="switch" aria-checked={model.active} disabled={disabled || !!reason}
            aria-label={label + ' 모델 활성 상태'} onClick={() => toggle(!model.active)}>
            {model.active ? '활성' : '비활성'}
          </button>
          {reason && <small>{reason}</small>}
        </td>
        <PromptActions key={version} model={model} label={label} disabled={disabled} toggle={toggle} />
      </tr>;
    })}
  </tbody>;
}

export function ModelOverview() {
  const { bureau, revision, busy, refresh } = usePortal();
  const { data, previous, error } = useData<{items: BureauModels[]}>(bureau, '/admin/model-status', revision);
  const result = data ?? previous;
  if (error) return <div role="alert" className="pp-hint pp-alert">{problem(error)}
    <button disabled={busy} onClick={refresh}>다시 시도</button></div>;
  if (!result) return <div className="pp-wait" role="status">심사국별 AI 모델 불러오는 중</div>;
  return <section className="pp-admin-panel pp-model-overview" aria-labelledby="pp-model-status-title" aria-busy={!data}>
    <header className="pp-head">
      <h2 id="pp-model-status-title">전체 심사국 활성 현황</h2>
      <small>심사국 {result.items.length}개</small>
    </header>
    <table aria-labelledby="pp-model-status-title">
      <thead><tr>
        <th scope="col">심사국</th><th scope="col">AI 모델</th><th scope="col">모델 상태</th>
        <th scope="col">활성 프롬프트</th><th scope="col">프롬프트 관리</th>
      </tr></thead>
      {result.items.map(row => <BureauRows key={row.bureau} row={row} disabled={busy || !data} />)}
    </table>
    <p>모델을 끄면 선택한 프롬프트는 유지되고 새 의뢰에서 해당 모델이 제외됩니다. 모델마다 한 버전만 활성화할 수 있습니다.</p>
  </section>;
}
