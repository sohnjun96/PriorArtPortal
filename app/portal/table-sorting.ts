import { constructSortFn, createSortedRowModel, rowSortingFeature, tableFeatures } from '@tanstack/react-table';

export const sortFeatures = tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel() });
const collator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });
export const compareValues = constructSortFn({
  sort: (a, b) => typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(String(a), String(b)),
});
