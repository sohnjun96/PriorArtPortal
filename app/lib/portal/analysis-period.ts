export function shiftMonth(month: string, offset: number) {
  const date = new Date(month + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

export const launchMonth = '2027-02';
const firstYearEnd = shiftMonth(launchMonth, 11);

export function inFirstYear(month: string, span = 1) {
  return month >= launchMonth && month <= firstYearEnd && shiftMonth(month, 1 - span) >= launchMonth;
}

export function monthOptions(current: string, selected: string, available: string[]) {
  const months = [current, selected, ...available].filter(month => month && month <= current);
  return [...new Set(months)].sort().reverse();
}

export function periodLabel(month: string, span: number) {
  if (!month) return '전체 기간';
  return span > 1 ? shiftMonth(month, 1 - span) + ' ~ ' + month : month;
}
