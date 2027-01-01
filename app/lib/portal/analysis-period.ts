export function shiftMonth(month: string, offset: number) {
  const date = new Date(month + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

// Statistical planning assumptions only. Intake policy is set separately by each bureau.
export const project = { start: '2027-02', months: 12, examiners: 1_000, monthlyLimit: 5 } as const;
export const projectMonths = Array.from({ length: project.months }, (_, i) => shiftMonth(project.start, i));
export const projectEnd = projectMonths[project.months - 1];
export const projectPeriod = { month: projectEnd, span: String(project.months) };

export function inProject(month: string, span: number) {
  return span > 0 && projectMonths.indexOf(month) >= span - 1;
}

export function isProjectPeriod(month: string, span: number) {
  return month === projectEnd && span === project.months;
}

export function periodLabel(month: string, span: number) {
  if (!month) return '전체 기간';
  const label = span > 1 ? shiftMonth(month, 1 - span) + ' ~ ' + month : month;
  return isProjectPeriod(month, span) ? '사업 기간 ' + label : label;
}
