export const PUBLIC_BUREAUS = ['기획국', '융합국', '전기국', '화학국', '기계국', '반도체단'] as const;
export const BUREAUS = [...PUBLIC_BUREAUS, '평가'] as const;
export const SAMPLE_BUREAU = '샘플';
export type Bureau = typeof BUREAUS[number] | typeof SAMPLE_BUREAU;

// A user's home bureau is a personal workspace, not an implicit management grant.
export function managedBureaus(actor: { bureau: string; role: string; frontierBureaus: string[] }): string[] {
  const available = actor.bureau === SAMPLE_BUREAU ? [SAMPLE_BUREAU] : PUBLIC_BUREAUS;
  return available.filter(name => actor.role === 'admin' ||
    (actor.role === 'frontier' && actor.frontierBureaus.includes(name)));
}

export function isLocalSampleHost(hostname: string) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

// Check before routing, including server components and legacy patent demos.
// Forwarded headers and cookies cannot enable sample access.
export function blockRemoteSample(url: URL) {
  if (isLocalSampleHost(url.hostname)) return false;
  if (url.searchParams.getAll('bureau').includes(SAMPLE_BUREAU) || url.searchParams.getAll('demo').includes('1')) return true;
  let path = url.pathname;
  // The router and parseBureauRoute can each decode a path component.
  for (let i = 0; i < 2 && path.includes('%'); i++) {
    try { path = decodeURIComponent(path); } catch { break; }
  }
  return path.split('/').some(segment => segment === SAMPLE_BUREAU || segment === SAMPLE_BUREAU + '.rsc');
}

export function parseBureau(value: unknown): Bureau | null {
  return typeof value === 'string' && (value === SAMPLE_BUREAU || (BUREAUS as readonly string[]).includes(value)) ? value as Bureau : null;
}

// Vinext can supply an encoded segment, while Next supplies a decoded segment.
export function parseBureauRoute(value: unknown): Bureau | null {
  if (typeof value !== 'string') return null;
  try { return parseBureau(decodeURIComponent(value)); } catch { return null; }
}

export function bureauPath(bureau?: Bureau | null, admin = false) {
  return bureau ? `/${bureau}${admin ? '/rhksfl' : ''}` : admin ? '/admin' : '/';
}

export function evaluationApiUrl(bureau?: Bureau | null, admin = false, userId = '') {
  const query = new URLSearchParams(admin ? { admin: '1' } : { userId });
  if (bureau) query.set('bureau', bureau);
  return `/api/evaluation?${query}`;
}
