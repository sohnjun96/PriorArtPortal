import type { ReactNode } from 'react';
import type { NoticeReason } from '@/app/lib/portal/notice-stats';
import { usePortal } from './common';
import { countText, inspectionReasons, noticeCount, noticeLabels, rateParts, unknownBasis,
  type OpenUsage, type Row, type Stats, type Table, type UsageRow } from './statistics-report';


export function NoticeTable({ table, stats, openUsage }: {
  table: Table; stats: Stats['noticeStats']; openUsage: OpenUsage;
}) {
  const { busy } = usePortal();
  const total: UsageRow = { name: 'AI 전체', notice: stats.total };

  function row(values: Row, index: number) {
    const item = stats.models[index];
    const subject: UsageRow = item ? { name: String(values[0]), model: item.model, notice: item } : total;
    const counts = item ?? stats.total;
    const unknown = unknownBasis(counts);
    function link(reason: NoticeReason, content: ReactNode) {
      const count = noticeCount(counts, reason);
      if (!count) return content;
      return <>
        <button className="pp-case-link" type="button" disabled={busy}
          aria-label={[subject.name, noticeLabels[reason], countText(count), '상세 보기'].join(' ')}
          onClick={() => openUsage({ row: subject, reason })}>{content}</button>
        <span className="pp-stat-print">{content}</span>
      </>;
    }
    return <tr key={item?.model ?? 'total'}>
      <th scope="row">{values[0]}</th>
      {values.slice(1).map((cell, i) => {
        const reason = inspectionReasons[i];
        const summary = reason === 'full';
        const parts = rateParts(cell);
        const text = reason === 'unresolved' ? cell + '건' : parts?.value ?? String(cell);
        return <td key={reason} data-label={summary ? '전부활용률' : table.columns[i + 1]}
          className={summary ? 'pp-full-total' : cell === '—' ? 'pp-stat-none' : undefined}>
          {link(reason, <>{text}{parts && <small> ({parts.sample})</small>}</>)}
          {summary && unknown > 0 && link('basis', '구분 미확인 ' + countText(unknown))}
        </td>;
      })}
    </tr>;
  }
  const heading = (name: string) => <th key={name} scope="col" rowSpan={2}>{name}</th>;
  return <>
    <div className="pp-table pp-notice-table" role="region" aria-label={table.name} tabIndex={0}>
      <table>
        <thead>
          <tr>{table.columns.slice(0, 2).map(heading)}
            <th scope="colgroup" colSpan={4}>전부활용률</th>
            {table.columns.slice(6).map(heading)}</tr>
          <tr>{table.columns.slice(2, 6).map(name => <th key={name} scope="col">{name}</th>)}</tr>
        </thead>
        <tbody>{table.rows.map(row)}</tbody>
        {table.total && <tfoot>{row(table.total, -1)}</tfoot>}
      </table>
    </div>
  </>;
}
