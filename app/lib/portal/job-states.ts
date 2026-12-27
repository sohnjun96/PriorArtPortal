export const jobStateNames: Record<string, string> = {
  queued: '조사 대기', in_progress: '조사 중', failed: '조사 실패', delivered: '납품 완료', cancelled: '취소',
};

export const jobStates = Object.keys(jobStateNames);
export const defaultJobStates = jobStates.filter(state => state !== 'delivered' && state !== 'cancelled');
