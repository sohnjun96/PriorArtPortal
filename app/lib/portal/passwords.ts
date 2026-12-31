import { timingSafeEqual } from 'node:crypto';
import { passwordError } from './accounts';
import { digest, iso, PortalError, required } from './common';

const iterations = 600_000;
const encoder = new TextEncoder();

export function equalSecret(a: string, b: string) {
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

async function derive(password: string, salt: string) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations,
  }, key, 256);
  return ['pbkdf2-sha256', iterations, salt, btoa(String.fromCharCode(...new Uint8Array(bits)))].join('$');
}

export async function hashPassword(password: unknown, previous?: string) {
  const error = passwordError(password);
  required(typeof password === 'string' && !error, error);
  required(password !== previous, '현재 비밀번호와 다른 비밀번호를 입력하세요.');
  const salt = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  return derive(password, salt);
}

export async function verifyPassword(password: string, stored?: string) {
  // Do the same KDF work for a missing, disabled or ambiguous account.
  const hash = await derive(password, stored?.split('$')[2] || 'AAAAAAAAAAAAAAAAAAAAAA==');
  return equalSecret(hash, stored ?? '');
}

// Reserve attempts before running the KDF, including concurrent requests. A
// successful login clears the account counter and returns its IP reservation.
export async function reserveAttempt(db: D1Database, request: Request, scope: string, loginId: string) {
  const ip = request.headers.get('CF-Connecting-IP');
  const account = await digest(scope + '/login/' + loginId);
  const source = ip && await digest(scope + '/ip/' + ip);
  const reserve = (key: string, limit: number) => db.prepare(`INSERT INTO portal_login_failures (source,failures,expires)
    VALUES (?,1,?) ON CONFLICT(source) DO UPDATE SET failures=failures+1 WHERE failures<?`)
    .bind(key, iso(60_000), limit);
  const [, ...attempts] = await db.batch([
    db.prepare('DELETE FROM portal_login_failures WHERE expires<=?').bind(iso()),
    reserve(account, 10), ...(source ? [reserve(source, 60)] : []),
  ]);
  if (attempts.some(value => !value.meta.changes))
    throw new PortalError(429, '로그인 시도가 많습니다. 1분 후 다시 시도하세요.', 'RATE_LIMITED');
  return [
    db.prepare('DELETE FROM portal_login_failures WHERE source=?').bind(account),
    ...(source ? [db.prepare('UPDATE portal_login_failures SET failures=failures-1 WHERE source=? AND failures>0').bind(source)] : []),
  ];
}
