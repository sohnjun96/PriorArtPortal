export const maxExaminerLimit = 10_000;
export const maxBureauLimit = 1_000_000;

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
    : shared <= 0 ? '심사국 전체 의뢰 한도에 도달했습니다.'
    : personal <= 0 ? '심사관별 의뢰 한도에 도달했습니다.' : '';
  return { remaining: reason ? 0 : Math.min(personal, shared), reason };
}
