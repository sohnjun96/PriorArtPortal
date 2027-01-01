import { managedBureaus, SAMPLE_BUREAU } from '@/app/lib/bureaus';
import { day, integer, required } from './common';
import { koreaDate } from './prompts';
import type { Ctx } from './store';

type Summary = {
  visitors: number; loginFailures: number; requests: number; deliveries: number; errors: number;
  total: number; failures: number;
};
type EventRow = {
  id: string; created: string; bureau: string; actor: string; login: string | null; division: string | null;
  action: string; resource: string; failed: number; account: string | null; number: string | null; model: string | null;
};
export type ActivityPage = Awaited<ReturnType<typeof activityLog>>;

const names: Record<string, string> = {
  'login.success': '로그인', 'login.failure': '로그인', 'system.error': '시스템 오류',
  'user.create': '계정 생성', 'user.profile': '계정 정보 변경', 'user.disable': '계정 정지',
  'user.restore': '계정 복구', 'frontier.replace': '권한 변경', 'password.change': '비밀번호 변경',
  'password.reset': '비밀번호 초기화', 'key.issue': 'API 키 발급', 'key.revoke': 'API 키 폐기',
  'POST /requests': '조사 의뢰', 'POST /api/v2/assignments/sync': 'PC 작업 배정',
  'PUT /notice': '공지 변경', 'IMPORT evaluation_workspace': '평가 이관',
};

function actionName(action: string) {
  if (Object.hasOwn(names, action)) return names[action];
  if (action.endsWith('/cancel')) return '의뢰 취소';
  if (action.endsWith('/claim')) return '작업 접수';
  if (action.endsWith('/release')) return '작업 반납';
  if (action.endsWith('/failure')) return 'AI 작업 실패';
  if (action.endsWith('/recall')) return '작업 회수';
  if (action.endsWith('/retry')) return '작업 재시도';
  if (action.endsWith('/results') || action.endsWith('/deliveries')) return 'AI 납품';
  if (action.endsWith('/evaluation')) return '평가 완료';
  if (action.startsWith('PUT /results/')) return 'AI 납품 수정';
  if (action.endsWith('/policy')) return '운영 설정 변경';
  if (action.endsWith('/utilization')) return '활용 여부 판정';
  if (action.endsWith('/utilization/manual')) return action.startsWith('DELETE') ? '직권 판정 취소' : '직권 판정';
  return '업무 처리';
}

function displayEvent(row: EventRow) {
  const admin = row.actor === 'portal-admin' || row.actor === 'sample-admin';
  const user = admin ? '총괄 관리자' : row.login ?? (row.actor === 'sample-examiner' ? '샘플 심사관'
    : row.actor === 'sample-frontier' ? '샘플 AI 프론티어' : row.action === 'system.error' ? '시스템' : '미확인');
  const number = /^(\d{2})-?(\d{4})-?\d{7}$/.exec(row.number ?? '');
  const target = number ? number[1] + '-' + number[2] + '-*******'
    : row.account ?? (row.action === 'system.error' ? 'HTTP ' + row.resource : row.resource === row.bureau ? row.bureau : '');
  return {
    id: row.id, created: row.created, user, bureau: row.bureau === 'portal' ? '공통' : row.bureau,
    division: admin ? '총괄' : row.division, action: actionName(row.action), target, failed: !!row.failed,
    model: number ? row.model : null, requestId: row.action === 'system.error' ? row.id : undefined,
  };
}

const size = 25;
export async function activityLog(c: Ctx) {
  c.allow(c.admin && c.actor.via === 'session');
  const date = day(c.query.get('date') ?? koreaDate());
  const page = integer(Number(c.query.get('page') ?? 1), 1, 1_000_000);
  const result = c.query.get('result') ?? '';
  required(['', 'success', 'failure'].includes(result), '처리 결과를 확인해 주세요.');
  const bureaus = c.query.get('all') === '1' && c.bureau !== SAMPLE_BUREAU
    ? [...managedBureaus(c.actor), 'portal'] : [c.bureau];
  const start = Date.parse(date + 'T00:00:00+09:00');
  const bounds = [...bureaus, new Date(start).toISOString(), new Date(start + 86400000).toISOString()];
  const scope = 'bureau IN (' + bureaus.map(() => '?').join(',') + ')';
  // Both index ranges cover just one Korean calendar day. Resolve names and targets only for the visible page.
  const feed = `WITH events AS (
    SELECT id,created,actor,bureau,action,resource,0 AS auth,
      (action='system.error' OR action GLOB 'POST /jobs/*/failure') AS failed
    FROM portal_events WHERE ${scope} AND created>=? AND created<?
    UNION ALL
    SELECT id,created_at,actor_id,bureau,action,target_id,1,action='login.failure'
    FROM portal_auth_events WHERE ${scope} AND created_at>=? AND created_at<?
  )`;
  const [totals, rows] = await c.db.batch([
    c.sql(`${feed} SELECT count(*) AS total, count(*) FILTER (WHERE failed) AS failures,
      count(DISTINCT actor) FILTER (WHERE action='login.success') AS visitors,
      count(*) FILTER (WHERE action='login.failure') AS loginFailures,
      count(*) FILTER (WHERE action='POST /requests') AS requests,
      count(*) FILTER (WHERE action GLOB 'POST /jobs/*/results'
        OR action GLOB 'POST /api/v2/assignments/*/jobs/*/deliveries') AS deliveries,
      count(*) FILTER (WHERE action='system.error') AS errors FROM events`, ...bounds, ...bounds),
    c.sql(`${feed}, recent AS MATERIALIZED (
      SELECT * FROM events ${result ? 'WHERE failed=' + Number(result === 'failure') : ''}
      ORDER BY created DESC,id DESC LIMIT ? OFFSET ?
    )
    SELECT e.*,u.division,l.login_id AS login,t.login_id AS account,r.number,j.model
      FROM recent e
      LEFT JOIN portal_users u ON u.id=e.actor
      LEFT JOIN portal_account_logins l ON l.user_id=u.id
      LEFT JOIN portal_account_logins t ON e.auth=1 AND t.user_id=e.resource
      LEFT JOIN portal_results s ON e.auth=0 AND s.id=e.resource
      LEFT JOIN portal_jobs j ON e.auth=0 AND j.id=coalesce(s.job_id,e.resource)
      LEFT JOIN portal_requests r ON e.auth=0 AND r.id=coalesce(j.request_id,e.resource) AND r.bureau=e.bureau
      ORDER BY e.created DESC,e.id DESC`, ...bounds, ...bounds, size, (page - 1) * size),
  ]);
  const summary = totals.results[0] as Summary;
  const total = result === 'failure' ? summary.failures : result === 'success' ? summary.total - summary.failures : summary.total;
  return { date, summary, total, page, pages: Math.ceil(total / size), items: (rows.results as EventRow[]).map(displayEvent) };
}
