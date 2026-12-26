import { useState } from 'react';
import type { NoticeReason } from '@/app/lib/portal/notice-stats';
import { RecordDialog } from './admin-dialog';
import { NoticeCaseList } from './notice-table';
import { noticeCount, noticeLabels, performanceScope, type PerformanceRow } from './statistics-report';

export type UsageSelection = { row: PerformanceRow; reason: NoticeReason };

export function UsageDialog({ row, reason, filter, close }: UsageSelection & { filter: string; close: () => void }) {
  const [grade, setGrade] = useState(reason);
  const [basis, setBasis] = useState<NoticeReason>('full');
  const selected = grade === 'full' ? basis : grade;
  const count = (key: NoticeReason) => noticeCount(row.notice, key);
  const { params, caption } = performanceScope(row, filter);
  const summary = reason === 'started' || reason === 'classified';

  function choices(label: string, keys: NoticeReason[], current: NoticeReason, select: (next: NoticeReason) => void) {
    return <div className="pp-stat-choices" role="group" aria-label={label}>
      {keys.map((key, index) => <button key={key} type="button" aria-pressed={key === current}
        disabled={!count(key)} onClick={() => select(key)}>
        {index === 0 ? '전체' : noticeLabels[key]} <strong>{count(key).toLocaleString('ko-KR')}건</strong>
      </button>)}
    </div>;
  }

  return <RecordDialog size="report" close={close} title={<>
    {noticeLabels[reason]} 상세 <span className="pp-stat-total">{count(reason).toLocaleString('ko-KR')}건</span>
    <small>{caption}</small>
  </>}>
    <div className="pp-record-scroll pp-stat-dialog-body pp-usage-details">
      {summary && choices('활용 판정', reason === 'started' ? ['started', 'full', 'partial', 'none', 'unresolved']
        : ['classified', 'full', 'partial', 'none'], grade, next => { setGrade(next); setBasis('full'); })}
      {grade === 'full' && choices('전부활용 유형', count('basis')
        ? ['full', 'directGrant', 'noInventive', 'fullMatch', 'basis']
        : ['full', 'directGrant', 'noInventive', 'fullMatch'], basis, setBasis)}
      <div className="pp-notice-cases pp-stat-results">
        <NoticeCaseList key={selected} model={row.model} filter={params.toString()} reason={selected} total={count(selected)} />
      </div>
    </div>
  </RecordDialog>;
}
