import { useState } from 'react';
import type { UsageAnalysisData, UsageBand } from '@/app/lib/portal/usage-analysis';
import { Empty, problem, useData, usePortal } from './common';
import { NoticeBatch, NoticeBatchButton, type useNoticeBatch } from './notice-batch';
import { NoticeTable } from './notice-table';
import { Grid } from './statistics-grid';
import { classified, countText, noticeCount, noticeLabels, percent, rateText, reportTables,
  type OpenUsage, type Row, type Stats, type Table, type UsageRow } from './statistics-report';

const bands: Record<UsageBand, string> = {
  high: '4점 이상', middle: '3점 이상 4점 미만', low: '3점 미만', pending: '평가 미완료·점수 없음',
};
const reasons = ['classified', 'full', 'partial', 'none', 'used'] as const;

export function usageAnalysisTable(data: UsageAnalysisData): Table {
  const subjects = new Map<Row, UsageRow>();
  const rows = data.bands.map(b => {
    const n = classified(b);
    const cells = reasons.map(reason => reason === 'classified' ? n : n ? rateText(noticeCount(b,reason), n) : '—');
    const row = [bands[b.band], ...cells, b.references ? rateText(b.matches,b.references) : '—', b.references || '—'];
    subjects.set(row, { name: '의뢰별 평균 ' + row[0], scoreBand: b.band, notice: b });
    return row;
  });
  return {
    name: '품질점수별 통지서 활용',
    columns: ['의뢰별 평균 점수', ...reasons.map(key => noticeLabels[key]), '문헌 일치율', '대조 문헌'],
    rows, usage: { subjects, reasons },
  };
}

export function UsageAnalysis({ stats, all, filter, openUsage, batch }: {
  stats: Stats; all: boolean; filter: string; openUsage: OpenUsage; batch: ReturnType<typeof useNoticeBatch>;
}) {
  const { bureau, revision, refresh, busy } = usePortal();
  const [scores, setScores] = useState(false);
  const { data, error } = useData<UsageAnalysisData>(bureau, scores ? '/stats/monthly?detail=usage-analysis&' + filter : '', revision);
  const notices = stats.noticeStats;
  const total = notices.total;
  const n = classified(total);
  const used = total.full + total.partial;
  return <section className="pp-stat-panel pp-stat-notices">
    <header>
      <div className="pp-stat-switch" role="group" aria-label="활용률 분석 기준">
        <button type="button" aria-pressed={!scores} onClick={() => setScores(false)}>통지서 점검</button>
        <button type="button" aria-pressed={scores} onClick={() => setScores(true)}>품질점수별</button>
      </div>
      <div className="pp-row">
        {!scores && <small>심사이력 확인 {total.checked.toLocaleString('ko-KR')} / {countText(total.delivered)}</small>}
        {total.delivered > 0 && !scores && <NoticeBatchButton stats={notices} batch={batch} />}
      </div>
    </header>
    {total.delivered > 0 && (!scores || batch.busy) && <div className="pp-stat-history"><NoticeBatch stats={notices} batch={batch} /></div>}
    {!scores ? <>
      <div className="pp-usage-summary">
        <button type="button" className="pp-usage-link" disabled={busy || !used}
          onClick={() => openUsage({ row: { name: 'AI 전체', notice: total }, reason: 'used' })}>
          전부·일부활용 <strong>{percent(used,n)}</strong>{n > 0 && <small>({used.toLocaleString('ko-KR')} / {countText(n)})</small>}
        </button>
      </div>
      <NoticeTable stats={notices} table={reportTables(stats, all, 'screen').notices} openUsage={openUsage} />
    </> : error ? <div role="alert" className="pp-hint pp-alert">{problem(error)} <button onClick={refresh}>다시 시도</button></div>
      : !data ? <div role="status" className="pp-stat-loading">활용률 집계 중</div>
      : !data.bands.length ? <Empty>착수한 의뢰가 없습니다.</Empty>
      : <Grid table={usageAnalysisTable(data)} openUsage={openUsage} />}
  </section>;
}
