import { Fragment, useMemo, type ReactNode } from 'react';
import { useTable, type OnChangeFn, type RowData, type SortingState } from '@tanstack/react-table';
import AppIcon from '@/app/components/app-icon';
import { compareValues, sortFeatures } from './table-sorting';

export type AdminColumn<T> = {
  id: string; header: string; accessorFn?: (row: T) => string | number | undefined; sortDescFirst?: boolean;
};
export type AdminSort = { sorting: SortingState; onChange: OnChangeFn<SortingState> };

// Record pages are ordered by the server. Complete account and participation lists sort locally.
export function AdminTable<T extends RowData>({ label, data, columns, getRowId, sort, manual = false, mobile = false, children }: {
  label: string; data: T[]; columns: AdminColumn<T>[]; getRowId: (row: T) => string;
  sort?: AdminSort; manual?: boolean; mobile?: boolean; children: (row: T) => ReactNode;
}) {
  const definitions = useMemo(() => columns.map(column => ({
    accessorKey: column.id, sortDescFirst: false, ...column, sortFn: compareValues, sortUndefined: 'last' as const,
  })), [columns]);
  const table = useTable({
    features: sortFeatures, data, columns: definitions, getRowId, manualSorting: manual,
    enableMultiSort: false, enableSortingRemoval: false,
    ...(sort && { state: { sorting: sort.sorting }, onSortingChange: sort.onChange }),
  });
  const sorted = table.getAllLeafColumns().find(column => column.getIsSorted());
  const sortable = manual || data.length > 1 || !!sorted;

  return <>
    {mobile && sortable && <div className="pp-list-sort">
      <span>정렬 기준</span>
      <select aria-label={label + ' 정렬 기준'} value={sorted?.id ?? ''} onChange={event => {
        const id = event.target.value;
        if (id) table.getColumn(id)?.toggleSorting();
        else table.resetSorting();
      }}>
        <option value="">기본 순서</option>
        {columns.map(column => <option key={column.id} value={column.id}>{column.header}</option>)}
      </select>
      {sorted && <button type="button" aria-label={label + (sorted.getIsSorted() === 'desc' ? ' 오름차순 정렬' : ' 내림차순 정렬')}
        onClick={sorted.getToggleSortingHandler()}>
        <AppIcon name={sorted.getIsSorted() === 'desc' ? 'arrow-down' : 'arrow-up'} size={16} />
      </button>}
    </div>}
    <table aria-label={label} className="pp-admin-table">
      <thead>{table.getHeaderGroups().map(group => <tr key={group.id}>
        {group.headers.map(({ id, column }) => {
          const direction = column.getIsSorted();
          const title = String(column.columnDef.header);
          return <th key={id} scope="col" aria-label={title}
            aria-sort={direction ? direction === 'asc' ? 'ascending' : 'descending' : undefined}>
            {sortable ? <button type="button" onClick={column.getToggleSortingHandler()}>
              {title}<AppIcon name={!direction ? 'sort-v' : direction === 'asc' ? 'arrow-up' : 'arrow-down'} size={15} />
            </button> : title}
          </th>;
        })}
      </tr>)}</thead>
      <tbody>{table.getRowModel().rows.map(row => <Fragment key={row.id}>{children(row.original)}</Fragment>)}</tbody>
    </table>
  </>;
}
