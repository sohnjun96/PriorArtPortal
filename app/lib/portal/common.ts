export class PortalError extends Error {
  constructor(public status: number, message: string, public code = 'INVALID_REQUEST') {
    super(message);
  }
}

export function conflict(message = '작업 상태가 변경되었습니다. 최신 목록을 확인해 주세요.') {
  return new PortalError(409, message, 'CONFLICT');
}

export function required(condition: unknown, message: string): asserts condition {
  if (!condition) throw new PortalError(400, message);
}

export function value(input: unknown, max = 200, optional = false): string {
  if (input == null && optional) return '';
  required(typeof input === 'string' && (optional || input.trim()) && !input.includes('\0') && input.length <= max, '입력값의 형식이나 길이를 확인해 주세요.');
  return input.trim();
}

export function object(input: unknown): Record<string, unknown> {
  required(input && typeof input === 'object' && !Array.isArray(input), 'JSON 객체를 입력해 주세요.');
  return input as Record<string, unknown>;
}

export function integer(input: unknown, min: number, max: number): number {
  required(typeof input === 'number' && Number.isSafeInteger(input) && input >= min && input <= max, min + '~' + max + ' 범위의 정수를 입력해 주세요.');
  return input;
}

export function day(input: unknown) {
  const date = value(input, 10);
  required(/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10) === date, '날짜를 YYYY-MM-DD 형식으로 확인해 주세요.');
  return date;
}

export const id = () => crypto.randomUUID();
export const iso = (offset = 0) => new Date(Date.now() + offset).toISOString();
export async function digest(text: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}
