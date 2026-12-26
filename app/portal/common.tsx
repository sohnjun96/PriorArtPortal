import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import AppIcon from '@/app/components/app-icon';
import type { RequestEvaluation } from '@/app/lib/portal/request-evaluation';

export function apiUrl(bureau: string, path: string) {
  return '/api/v1' + path + (path.includes('?') ? '&' : '?') + new URLSearchParams({ bureau });
}

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function call<T>(bureau: string, path: string, method = 'GET', data?: unknown, key?: string): Promise<T> {
  const response = await fetch(apiUrl(bureau, path), {
    method, cache: 'no-store',
    headers: method === 'GET' ? {} : {
      'Content-Type': 'application/json',
      'Idempotency-Key': key || crypto.randomUUID(),
    },
    body: data == null ? undefined : JSON.stringify(data),
  });
  const value = await response.json().catch(() => null) as (T & {error?: string}) | null;
  if (!response.ok) {
    const id = response.status >= 500 && response.headers.get('X-Request-ID');
    const message = value?.error || '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.';
    throw new ApiError(message + (id ? ' 요청 번호 · ' + id : ''), response.status);
  }
  if (value == null && response.status !== 204) throw new Error('서버 응답을 확인할 수 없습니다.');
  return value as T;
}

export function problem(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError) ? error.message : '연결을 확인한 뒤 다시 시도해 주세요.';
}

export function useData<T>(bureau: string, path: string, revision = 0): { data?: T; previous?: T; error?: unknown } {
  const id = [bureau, path, revision].join('/');
  const [response, setResponse] = useState<{ id: string; data?: T; error?: unknown }>();
  useEffect(() => {
    if (!path) return;
    let active = true;
    call<T>(bureau, path).then(data => {
      if (active) setResponse({ id, data });
    }, error => {
      if (active) setResponse({ id, error });
    });
    return () => { active = false; };
  }, [bureau, id, path]);
  return response?.id === id ? response : { previous: response?.data };
}

export type Run = (action: () => Promise<void>, success?: string, onError?: (message: string) => void) => void;
export type FlushEvaluation = () => Promise<boolean>;
export type DataScope = 'combined' | 'real' | 'demo';
export type PortalState = {
  scope: DataScope; setScope: (scope: DataScope) => void;
  bureaus: string[]; selectBureau: (name: string) => void;
  dataPrefix: '' | '/admin/deliveries';
  bureau: string; busy: boolean; run: Run; refresh: () => void; revision: number;
  setDirty: (dirty: boolean) => void; discard: () => boolean;
  trackEvaluation: (id: string, flush?: FlushEvaluation) => void;
  flushEvaluations: () => Promise<boolean[]> | undefined;
};
export const PortalContext = createContext<PortalState | null>(null);
export function usePortal() {
  const ctx = useContext(PortalContext);
  if (!ctx) throw new Error('포털 연결을 확인해 주세요.');
  return ctx;
}

export function Data<T>({ path, children }: { path: string; children: (data: T) => ReactNode }) {
  const { bureau, revision, refresh } = usePortal();
  const { data, error } = useData<T>(bureau, path, revision);
  if (error) return <div role="alert" className="pp-hint pp-alert">{problem(error)} <button onClick={refresh}>다시 시도</button></div>;
  if (!data) return <div className="pp-wait" role="status">불러오는 중</div>;
  return children(data);
}

export function Heading({ title, info, children }: { title: string; info?: string; children?: ReactNode }) {
  return <div className="pp-head"><div><h1>{title}</h1>{info && <p>{info}</p>}</div>{children}</div>;
}

export function ScopePicker() {
  const { scope, setScope, busy } = usePortal();
  return <select className="pp-data-scope" aria-label="자료 구분" value={scope} disabled={busy}
    onChange={event => setScope(event.target.value as DataScope)}>
    <option value="combined">전체 (데모 포함)</option>
    <option value="real">운영만</option>
    <option value="demo">데모만</option>
  </select>;
}

export function BureauPicker({ label = '심사국', all, onChange }: {
  label?: string; all?: boolean; onChange?: (all: boolean) => void;
}) {
  const { bureau, bureaus, selectBureau, busy, dataPrefix } = usePortal();
  if (dataPrefix || bureaus.length < 2) return null;
  return <select aria-label={label} value={all ? '' : bureau} disabled={busy} onChange={event => {
    const name = event.target.value;
    if (name) selectBureau(name);
    onChange?.(!name);
  }}>
    {all !== undefined && <option value="">전체 심사국</option>}
    {bureaus.map(name => <option key={name}>{name}</option>)}
  </select>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="pp-empty"><AppIcon name="folder" size={34} />{children}</div>;
}

export function Download({ path, children }: { path: string; children: ReactNode }) {
  const { bureau, run, busy } = usePortal();
  return <button type="button" disabled={busy} className="pp-small" onClick={() => run(async () => {
    const res = await fetch(apiUrl(bureau, path), { cache: 'no-store' });
    if (!res.ok) throw new ApiError((await res.json().catch(() => null) as {error?: string} | null)?.error || '파일을 불러오지 못했습니다.', res.status);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await res.blob());
    const disposition = res.headers.get('content-disposition') || '';
    const file = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1] || /filename="?([^";]+)/i.exec(disposition)?.[1];
    link.download = file ? decodeURIComponent(file) : path.includes('/publication') ? '공개공보.pdf' : path.endsWith('/claims') ? '청구범위.json' : '보고서.md';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  })}><AppIcon name="document-download" size={17} />{children}</button>;
}

export const timeText = (value?: string | null) => value ? new Date(value).toLocaleString('ko-KR', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Seoul', hour12: false,
}) : '—';

const koreanDate = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Seoul',
});
export const dateText = (value: string) => koreanDate.format(new Date(value));
export const numberText = (value: string) => value.replace(/^(\d{2})(\d{4})(\d{7})$/, '$1-$2-$3');
export const modelText = (model: string) => model === 'chatgpt' ? 'ChatGPT' : model === 'claude' ? 'Claude' : model;
const statusNames: Record<string, string> = {
  pending: '접수', queued: '조사 대기', in_progress: '조사 중', delivered: '납품 완료', failed: '조사 실패',
  cancelled: '취소', partial: '일부 납품', complete: '납품 완료', waiting: '평가 대기', reviewing: '평가 중', rating: '일부 평가', evaluated: '평가 완료',
};

export function Status({ state }: { state: string }) {
  return <span className="pp-status" data-state={state}>{statusNames[state] ?? state}</span>;
}

export const evaluationColumns = ['인용 여부','품질점수'] as const;

export function RequestEvaluationCells({ evaluation }: { evaluation?: RequestEvaluation }) {
  return <>
    <td className="pp-record-cited" data-label={evaluationColumns[0]} data-cited={!!evaluation?.cited}
      title={evaluation && '인용 문헌 수 / 전체 납품 문헌 수'}>
      {evaluation?.documents ? evaluation.cited + '/' + evaluation.documents : '—'}
    </td>
    <td className="pp-record-score" data-label={evaluationColumns[1]} title={evaluation && '평가한 문헌의 평균 품질점수'}>
      {evaluation?.avgScore == null ? '—' : <b>{evaluation.avgScore.toFixed(2)}</b>}
    </td>
  </>;
}
