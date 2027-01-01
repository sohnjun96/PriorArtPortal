export function shiftMonth(month: string, offset: number) {
  const date = new Date(month + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

export function periodLabel(month: string, span: number) {
  if (!month) return '전체 기간';
  return span > 1 ? shiftMonth(month, 1 - span) + ' ~ ' + month : month;
}
