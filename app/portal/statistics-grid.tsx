import { useMemo } from 'react';
import { useTable } from '@tanstack/react-table';
import AppIcon from '@/app/components/app-icon';
import { Empty, usePortal } from './common';
import { breakdownLabels, gridOptions, noticeCount, noticeLabels, rateParts, type ModelGroup, type OpenUsage, type Row, type Table } from './statistics-report';
import { StatValue } from './statistics-charts';

export type OpenModels = (group: ModelGroup) => void;
export type OpenGroup = (bureau: string, division?: string) => void;

export function Grid({ table, openModels, openUsage, openGroup }: {
  table: Table; openModels?: OpenModels; openUsage?: OpenUsage; openGroup?: OpenGroup;
}) {
  const options = useMemo(() => gridOptions(table), [table]);
  const grid = useTable(options);
  const { busy } = usePortal();
  const { rows } = grid.getRowModel();
  if (!rows.length) return <Empty>집계 자료가 없습니다.</Empty>;
  const styles = table.columns.map(name =>
    [breakdownLabels.cpc, '심사과', '심사관 ID', 'AI 모델', '비교 모델', '모델 버전', '프롬프트 버전', '상태'].includes(name) ? 'pp-stat-label'
      : ['평가율', '납품률', '인용률', '인용 의뢰 비율', '확정분 인용률', '완료율'].includes(name) ? 'pp-stat-rate' : undefined);
  function renderRow(row: Row, id: string) {
    const group = table.modelGroups?.get(row);
    const drill = table.drillRows?.get(row);
    const open = drill && openGroup ? () => openGroup(drill.bureau, drill.division)
      : group && openModels ? () => openModels(group) : undefined;
    const subject = table.usage?.subjects.get(row);
    return <tr key={id} className={open ? 'pp-stat-group' : undefined} data-drill-row={open && !subject}
      onClick={busy || subject ? undefined : open}>
      <th scope="row">{open ? <button type="button" disabled={busy} data-bureau={drill?.bureau} data-division={drill?.division}
        aria-label={row[0] + (drill && !drill.division ? ' 심사과별 통계 보기' : ' AI 모델별 통계 보기')}
        onClick={subject ? open : undefined}>
        {row[0]}<AppIcon name="arrow-right" size={16} />
      </button> : row[0]}</th>
      {row.slice(1).map((value,i) => {
        const parts = rateParts(value);
        const content = parts ? <StatValue {...parts} /> : table.shareColumns?.includes(table.columns[i+1]) && value !== '—'
          ? <span className="pp-share-cell">{value}<span aria-hidden="true"><i style={{width:String(value)}} /></span></span>
          : typeof value === 'number' ? value.toLocaleString('ko-KR') : value;
        const reason = table.usage?.reasons[i];
        const count = subject && reason && noticeCount(subject.notice, reason);
        return <td key={i} className={value === '—' ? 'pp-stat-none' : styles[i+1]}>
          {subject && reason && count && openUsage
            ? <button type="button" className="pp-usage-link" disabled={busy}
                aria-label={[row[0], noticeLabels[reason], parts ? value : count + '건', '상세 보기'].join(' ')}
                onClick={() => openUsage({ row: subject, reason })}>{content}</button>
            : content}
        </td>;
      })}
    </tr>;
  }
  return <div className="pp-table pp-stat-grid" role="region" aria-label={table.name} tabIndex={0}>
    <table>
      <thead>{grid.getHeaderGroups().map(group => <tr key={group.id}>
        {group.headers.map(({ column, id, index }) => {
          const sorted = column.getIsSorted();
          const title = table.columns[index];
          return <th key={id} className={styles[index]} scope="col"
            aria-sort={sorted ? sorted === 'asc' ? 'ascending' : 'descending' : undefined}>
            {rows.length > 1 ? <button type="button" onClick={column.getToggleSortingHandler()}>
              {title}<AppIcon name={!sorted ? 'sort-v' : sorted === 'asc' ? 'arrow-up' : 'arrow-down'} size={16} />
            </button> : title}
          </th>;
        })}
      </tr>)}</thead>
      <tbody>{rows.map(row => renderRow(row.original, row.id))}</tbody>
      {table.total && rows.length > 1 && <tfoot>{renderRow(table.total, 'total')}</tfoot>}
    </table>
  </div>;
}
