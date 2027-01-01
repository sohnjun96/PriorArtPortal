export const maxExaminerLimit = 10_000;
export const maxBureauLimit = 1_000_000;

// Requests are stored as UTC ISO strings. Bound the Korean calendar month without
// applying a date function to the indexed created column.
export function quotaPeriod(at = Date.now()) {
  const offset = 9 * 60 * 60 * 1000;
  const local = new Date(at + offset);
  const boundary = (month: number) => {
    const date = new Date(0);
    date.setUTCFullYear(local.getUTCFullYear(), month, 1);
    return new Date(date.getTime() - offset).toISOString();
  };
  return { start: boundary(local.getUTCMonth()), end: boundary(local.getUTCMonth() + 1) };
}

export type IntakePolicy = {
  limit: number;
  bureauLimit: number | null;
  requestsPaused: boolean;
};

export type RequestQuota = IntakePolicy & { used: number; bureauUsed: number };
export type BureauIntake = IntakePolicy & {
  bureau: string; bureauUsed: number; version: number; noticePublished: boolean;
};

export const pausedMessage = '이 심사국은 새 의뢰 접수를 일시 중지했습니다.';

export function requestAvailability({ limit, used, bureauLimit, bureauUsed, requestsPaused }: RequestQuota) {
  const personal = limit - used;
  const shared = bureauLimit === null ? Infinity : bureauLimit - bureauUsed;
  const reason = requestsPaused ? pausedMessage
    : shared <= 0 ? '심사국의 이번 달 의뢰 한도에 도달했습니다.'
    : personal <= 0 ? '이번 달 개인 의뢰 한도에 도달했습니다.' : '';
  return { remaining: reason ? 0 : Math.min(personal, shared), reason };
}
