import { useEffect, useMemo, useRef, useState } from 'react';
import { init, use as register, type ComposeOption } from 'echarts/core';
import { BarChart, type BarSeriesOption } from 'echarts/charts';
import { GridComponent, TooltipComponent, type GridComponentOption, type TooltipComponentOption } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import AppIcon from '@/app/components/app-icon';
import { countText } from './statistics-report';
import './delivery-week.css';

register([BarChart, GridComponent, TooltipComponent, SVGRenderer]);

type Daily = { date: string; requested: number; delivered: number };
type Props = { daily: Daily[]; asOf: string; month: string | null };
type Options = ComposeOption<BarSeriesOption | GridComponentOption | TooltipComponentOption>;
const weekdays = ['월', '화', '수', '목', '금', '토', '일'];
const measures = [
  { key: 'requested', label: '의뢰', color: '#2458d6' },
  { key: 'delivered', label: '납품 완료', color: '#007a72' },
] as const;
const dayMs = 86_400_000;
const dateOf = (day: number) => new Date(day * dayMs).toISOString().slice(0, 10);
const monday = (day: number) => day - (new Date(day * dayMs).getUTCDay() + 6) % 7;
const number = (n: number) => n.toLocaleString('ko-KR');

function range(start: number) {
  const from = dateOf(start), to = dateOf(start + 6);
  return (from + ' ~ ' + (from.slice(0, 4) === to.slice(0, 4) ? to.slice(5) : to)).replaceAll('-', '.');
}

function calendar({ daily, asOf, month }: Props) {
  // The report timestamp is UTC. Use integer KST calendar days for all navigation.
  const today = Math.floor((Date.parse(asOf) + 9 * 3_600_000) / dayMs);
  const rows = new Map<number, Daily>();
  let first = today, latest = -Infinity;
  for (const row of daily) {
    const day = Date.parse(row.date) / dayMs;
    if (day > today || !(row.requested || row.delivered)) continue;
    rows.set(day, row);
    first = Math.min(day, first);
    latest = Math.max(day, latest);
  }
  // Month filters apply to requests. Their final delivery may fall in a later month.
  const from = month ? Date.parse(month + '-01') / dayMs : monday(first);
  const monthEnd = month ? Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0) / dayMs : today;
  const to = Math.min(today, Math.max(monthEnd, latest));
  const lastWeek = monday(Math.max(from, to));
  const weeks = Array.from({ length: 1 + (lastWeek - monday(from)) / 7 }, (_, i) => lastWeek - 7 * i);
  const recent = Number.isFinite(latest) ? monday(latest) : lastWeek;
  return { rows, today, from, to, weeks, recent };
}

function weekDays({ rows, today, from, to }: ReturnType<typeof calendar>, start: number) {
  return weekdays.map((weekday, i) => {
    const day = start + i;
    const date = dateOf(day);
    const row = rows.get(day);
    const status = day > today ? '집계 전' : day < from || day > to ? '기간 외' : '';
    return { date, weekday, status, requested: row?.requested ?? 0, delivered: row?.delivered ?? 0 };
  });
}
type Days = ReturnType<typeof weekDays>;

function options(days: Days, width: number, print: boolean): Options {
  const compact = width < 540;
  const size = print ? 11 : compact ? 11 : 13;
  const peak = Math.max(...days.flatMap(day => [day.requested, day.delivered]));
  const digits = number(peak).length;
  const left = Math.max(compact ? 24 : 42, digits * 8 + 16);
  const right = compact ? 5 : 16;
  const rotate = digits * size * .63 + 2 > Math.min(54, (width - left - right) / 7 * .41);
  const series = measures.map(({ key, label, color }): BarSeriesOption => ({
    type: 'bar', name: label, data: days.map(day => day.status ? '-' : day[key]),
    barCategoryGap: compact ? '18%' : '30%', barGap: '24%', barMaxWidth: 44,
    itemStyle: { color, borderRadius: [4, 4, 0, 0] },
    label: {
      show: true, position: 'top', distance: 5, color, fontWeight: 700, fontSize: size,
      ...(rotate ? { rotate: 90, align: 'left', verticalAlign: 'middle' } : {}),
      formatter: p => typeof p.value === 'number' ? number(p.value) : '',
    },
    tooltip: { valueFormatter: v => typeof v === 'number' ? countText(v) : '—' },
  }));
  return {
    animation: false,
    textStyle: { fontFamily: '"Noto Sans KR Variable", sans-serif', color: '#475970', fontSize: size },
    grid: { left, right, top: rotate ? digits * 9 + 16 : 32, bottom: compact ? 66 : 54 },
    tooltip: {
      show: !print, trigger: 'axis', confine: true, renderMode: 'richText',
      axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(36,88,214,.055)' } },
    },
    xAxis: {
      type: 'category', data: days.map(d => d.date + ' (' + d.weekday + ')'),
      axisTick: { show: false }, axisLine: { lineStyle: { color: '#a5b5ce' } },
      axisLabel: {
        interval: 0, margin: 9, fontSize: size, fontWeight: 600, lineHeight: compact ? 16 : 19,
        formatter: (_, i) => {
          const { date, weekday, status } = days[i];
          const label = Number(date.slice(5, 7)) + '/' + Number(date.slice(8)) + (compact ? '\n' + weekday : ' (' + weekday + ')');
          return status ? label + '\n{note|' + status + '}' : label;
        },
        rich: { note: { fontWeight: 400, fontSize: compact ? 10 : 12, color: '#617086' } },
      },
    },
    yAxis: {
      type: 'value', min: 0, minInterval: 1, splitNumber: 4, max: peak ? undefined : 1,
      axisLabel: { fontSize: size }, splitLine: { lineStyle: { color: '#e5eaf3' } },
    },
    series,
  };
}

function WeekPlot({ days }: { days: Days }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = host.current!;
    const chart = init(node, undefined, { renderer: 'svg' });
    const media = window.matchMedia('print');
    const draw = () => {
      const width = media.matches ? 660 : node.clientWidth;
      const height = media.matches ? 218 : node.clientHeight;
      if (!width || !height) return;
      chart.resize({ width, height });
      chart.setOption(options(days, width, media.matches), true);
      node.querySelector('svg')?.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    };
    const observer = new ResizeObserver(draw);
    observer.observe(node);
    media.addEventListener('change', draw);
    draw();
    return () => {
      media.removeEventListener('change', draw);
      observer.disconnect();
      chart.dispose();
    };
  }, [days]);
  return <div className="pp-week-plot" ref={host} aria-hidden="true" />;
}

export default function DeliveryWeek({ daily, asOf, month }: Props) {
  const period = useMemo(() => calendar({ daily, asOf, month }), [daily, asOf, month]);
  const [selection, select] = useState<{ asOf: string; month: string | null; start: number }>();
  const start = selection?.asOf === asOf && selection.month === month && period.weeks.includes(selection.start)
    ? selection.start : period.recent;
  const days = useMemo(() => weekDays(period, start), [period, start]);
  const change = (start: number) => select({ asOf, month, start });
  const total = (key: 'requested' | 'delivered') => countText(days.reduce((sum, day) => sum + day[key], 0));
  return <section className="pp-stat-panel pp-delivery-week" aria-label="주간 의뢰·납품">
    <header>
      <h2>주간 의뢰·납품</h2>
      <div className="pp-week-period" role="group" aria-label="조회 주간">
        <button type="button" aria-label="이전 주" title="이전 주" disabled={start <= period.weeks.at(-1)!}
          onClick={() => change(start - 7)}><AppIcon name="arrow-left2" size={18} /></button>
        <span className="pp-stat-picker">
          <select value={start} aria-label="주간 선택" onChange={event => change(Number(event.target.value))}>
            {period.weeks.map(day => <option key={day} value={day}>{range(day)}</option>)}
          </select>
          <AppIcon name="arrow-down2" size={17} />
        </span>
        <button type="button" aria-label="다음 주" title="다음 주" disabled={start >= period.weeks[0]}
          onClick={() => change(start + 7)}><AppIcon name="arrow-right2" size={18} /></button>
        <span className="pp-stat-print">{range(start)}</span>
      </div>
      <div className="pp-dist-legend" role="status" aria-atomic="true">
        <span className="ui-sr-only">{range(start)} 주간 합계</span>
        {measures.map(({ key, label, color }) => <span key={key} style={{ '--outcome': color } as React.CSSProperties}>
          {label} <strong>{total(key)}</strong>
        </span>)}
      </div>
    </header>
    <WeekPlot days={days} />
    <div className="ui-sr-only">
      <table>
        <caption>{range(start)} 일별 의뢰·납품 건수</caption>
        <thead><tr><th scope="col">날짜</th><th scope="col">의뢰</th><th scope="col">납품 완료</th></tr></thead>
        <tbody>{days.map(day => <tr key={day.date}>
          <th scope="row">{day.date} ({day.weekday})</th>
          <td>{day.status || countText(day.requested)}</td>
          <td>{day.status || countText(day.delivered)}</td>
        </tr>)}</tbody>
        <tfoot><tr><th scope="row">주간 합계</th><td>{total('requested')}</td><td>{total('delivered')}</td></tr></tfoot>
      </table>
    </div>
  </section>;
}
