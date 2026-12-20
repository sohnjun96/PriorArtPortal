import { parseBureau, SAMPLE_BUREAU, type Bureau } from '@/app/lib/bureaus';
import { EvaluationError, type EvaluationActor } from '@/app/lib/evaluation';
import { database } from '@/app/lib/runtime-env';
import { productionSession } from './auth';

function checkOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if ((origin && origin !== new URL(request.url).origin) || request.headers.get('sec-fetch-site') === 'cross-site')
    throw new EvaluationError('요청 출처를 확인해 주세요.', 403);
}

async function current(request: Request) {
  const actor = await productionSession(request, database());
  if (!actor) throw new EvaluationError('해당 심사국의 선행기술조사 포털에 로그인해 주세요.', 401);
  return actor;
}

// Evaluate permissions before reading a potentially large request. Only the
// isolated exercise and a verified administrator can use the old role picker.
export async function legacyEvaluationIdentity(request: Request, bureau?: Bureau) {
  checkOrigin(request);
  if (new URL(request.url).searchParams.getAll('bureau').length > 1)
    throw new EvaluationError('심사국을 하나만 선택해 주세요.');
  if (bureau === SAMPLE_BUREAU) return (selection: EvaluationActor) => selection;
  const account = await current(request);
  if (account.role === 'admin') return (selection: EvaluationActor) => selection;
  if (!bureau || bureau !== account.bureau) throw new EvaluationError('해당 업무 공간에 접근할 수 없습니다.', 403);
  return (selection: EvaluationActor): EvaluationActor => {
    if (selection.admin || (selection.userId && selection.userId !== account.id))
      throw new EvaluationError('다른 사용자의 평가 계정을 사용할 수 없습니다.', 403);
    return { userId: account.id };
  };
}

export async function patentGuard(request: Request): Promise<Response | null> {
  try {
    checkOrigin(request);
    const values = new URL(request.url).searchParams.getAll('bureau');
    const bureau = parseBureau(values[0]);
    if (values.length && (values.length !== 1 || !bureau))
      throw new EvaluationError('유효한 심사국을 하나만 선택해 주세요.');
    if (bureau === SAMPLE_BUREAU)
      throw new EvaluationError('샘플에서는 외부 특허 조회와 AI 요약을 사용할 수 없습니다.', 403);
    const account = await current(request);
    if (bureau && account.role !== 'admin' && bureau !== account.bureau && !account.frontierBureaus.includes(bureau))
      throw new EvaluationError('해당 심사국의 조회 권한이 없습니다.', 403);
    return null;
  } catch (error) {
    const known = error instanceof EvaluationError;
    return Response.json({ error: known ? error.message : '로그인 상태를 확인할 수 없습니다.' }, {
      status: known ? error.status : 500, headers: { 'Cache-Control': 'private, no-store' },
    });
  }
}
