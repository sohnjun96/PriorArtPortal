import { managedBureaus } from '@/app/lib/bureaus';
import { required, value } from './common';
import { activePrompt, koreaDate, setPromptActive } from './prompts';
import { updatePolicy } from './requests';
import { defaultPolicy, type Ctx, type Policy } from './store';

export type BureauModels = {
  bureau: string;
  version: number;
  models: {
    name: string;
    active: boolean;
    prompts: { version: string; modelVersion: string; active: boolean }[];
  }[];
};

type Catalog = Pick<Policy, 'version' | 'models' | 'inactiveModels' | 'prompts'>;

function summarize(bureau: string, catalog: Catalog, date: string): BureauModels {
  const { version, models, inactiveModels = [], prompts = [] } = catalog;
  return {
    bureau, version,
    models: [...models, ...inactiveModels].map(name => {
      const entries = prompts.filter(p => p.model === name);
      const selected = activePrompt(entries, name, date);
      return {
        name, active: models.includes(name),
        prompts: entries.map(p => ({ version: p.version, modelVersion: p.modelVersion, active: p === selected })),
      };
    }),
  };
}

export async function modelStatus(c: Ctx): Promise<{ items: BureauModels[] }> {
  c.allow(c.admin && c.manager);
  const defaults = defaultPolicy();
  const date = koreaDate();
  type Row = { bureau: string; version: number | null; models: string | null; inactiveModels: string | null; prompts: string };
  // Keep prompt bodies and descriptions out of the cross-bureau query result.
  const rows = await c.all<Row>(`SELECT b.value AS bureau, p.version, json_extract(p.policy,'$.models') AS models,
    json_extract(p.policy,'$.inactiveModels') AS inactiveModels,
    (SELECT json_group_array(json_remove(entry.value,'$.content','$.description'))
      FROM json_each(p.policy,'$.prompts') entry) AS prompts
    FROM json_each(?) b LEFT JOIN portal_policies p ON p.bureau=b.value ORDER BY b.key`,
    JSON.stringify(managedBureaus(c.actor)));
  return { items: rows.map(row => summarize(row.bureau, {
    version: row.version ?? defaults.version,
    models: row.models ? JSON.parse(row.models) : defaults.models,
    inactiveModels: row.inactiveModels ? JSON.parse(row.inactiveModels) : [],
    prompts: JSON.parse(row.prompts),
  }, date)) };
}

export async function setModelStatus(c: Ctx): Promise<BureauModels> {
  c.allow(c.admin && c.manager);
  const date = koreaDate();
  const policy = await updatePolicy(c, current => {
    const model = value(c.body.model, 40);
    const { active, promptVersion } = c.body;
    required(typeof active === 'boolean', '활성 상태를 확인해 주세요.');
    const { models, inactiveModels = [], prompts = [] } = current;
    const enabled = models.includes(model);
    required(enabled || inactiveModels.includes(model), '등록된 AI 모델을 선택해 주세요.');
    if (promptVersion !== undefined) {
      const version = value(promptVersion, 80);
      const target = prompts.find(p => p.model === model && p.version === version);
      required(target, '이 AI 모델에 등록된 프롬프트 버전을 선택해 주세요.');
      const selected = activePrompt(prompts, model, date) === target;
      if (selected === active) return null;
      return { prompts: setPromptActive(prompts, target, active) };
    }
    if (enabled === active) return null;
    return {
      models: active ? [...models, model] : models.filter(name => name !== model),
      inactiveModels: active ? inactiveModels.filter(name => name !== model) : [...inactiveModels, model],
    };
  });
  return summarize(c.bureau, policy, date);
}
