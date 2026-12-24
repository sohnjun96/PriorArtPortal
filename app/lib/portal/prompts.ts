export type ModelPrompt = {
  model: string;
  modelVersion: string;
  version: string;
  description: string;
  content?: string;
  selected?: boolean;
  disabled?: boolean;
  effectiveDate: string;
};

export const promptContentLimit = 16000;

export function koreaDate(time = Date.now()) {
  return new Date(time + 9 * 3600_000).toISOString().slice(0, 10);
}

export function activePrompt(prompts: ModelPrompt[], model: string, date: string) {
  let current: ModelPrompt | undefined;
  for (const item of prompts) {
    if (item.model !== model || item.disabled) continue;
    if (item.selected) return item;
    if (item.effectiveDate && item.effectiveDate <= date && (!current || item.effectiveDate > current.effectiveDate))
      current = item;
  }
  return current;
}

export function setPromptActive(prompts: ModelPrompt[], target: ModelPrompt, active: boolean): ModelPrompt[] {
  return prompts.map(item => {
    if (item.model !== target.model) return item;
    const next = { ...item };
    if (active && item.version === target.version) {
      next.selected = true;
      delete next.disabled;
    } else {
      delete next.selected;
      // Keep legacy dates for reference without reactivating a version later.
      if (item.effectiveDate) next.disabled = true;
    }
    return next;
  });
}

export function promptConflict(prompts: ModelPrompt[]) {
  const versions = new Set<string>(), dates = new Set<string>(), selected = new Set<string>();
  for (const item of prompts) {
    const version = item.model + '/' + item.version.trim().toLowerCase();
    const date = item.model + '/' + item.effectiveDate;
    if (item.selected && item.disabled) return '비활성화된 프롬프트는 선택할 수 없습니다.';
    if (versions.has(version)) return '같은 AI에 동일한 프롬프트 버전을 등록할 수 없습니다.';
    if (item.effectiveDate && dates.has(date)) return '같은 AI에는 자동 적용일마다 한 버전만 등록할 수 있습니다.';
    if (item.selected && selected.has(item.model)) return 'AI별로 프롬프트 버전 하나만 선택할 수 있습니다.';
    versions.add(version);
    if (item.effectiveDate) dates.add(date);
    if (item.selected) selected.add(item.model);
  }
  return '';
}
