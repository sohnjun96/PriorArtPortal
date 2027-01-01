import { useEffect, useMemo, useRef } from 'react';
import { init, use as register } from 'echarts/core';
import { LineChart } from 'echarts/charts';
import { GridComponent, TooltipComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import type { TrendPoint } from '@/app/lib/portal/trend-analysis';
import { format, measure, metrics, sampleText, type Metric } from './trend-report';

register([LineChart, GridComponent, TooltipComponent, SVGRenderer]);

function series(points: TrendPoint[], weekly: boolean) {
  // Keep calendar gaps visible, even if no requests exist for an entire interval.
  const byDate = new Map(points.map(p => [p.date, p]));
  const d = new Date(points[points.length - 1].date + (weekly ? '' : '-01') + 'T00:00:00Z');
  const result = [];
  for (let i = 0; i < 12; i++) {
    const date = d.toISOString().slice(0,weekly ? 10 : 7);
    if (date < points[0].date) break;
    result.unshift({ date, item: byDate.get(date) });
    if (weekly) d.setUTCDate(d.getUTCDate() - 7);
    else d.setUTCMonth(d.getUTCMonth() - 1);
  }
  return result;
}

export default function TrendChart({ points, metric, weekly }: { points: TrendPoint[]; metric: Metric; weekly: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const entries = useMemo(() => series(points,weekly),[points,weekly]);
  useEffect(() => {
    const node = ref.current!;
    const chart = init(node, undefined, { renderer: 'svg' });
    const score = metric === 'score';
    const color = score ? '#7047b5' : metric === 'usage' ? '#00796a' : '#2458d6';
    chart.setOption({
      animation: false,
      textStyle: { fontFamily: '"Noto Sans KR Variable",sans-serif', color:'#475970' },
      grid: { left:score ? 43 : 55, right:28, top:27, bottom:35 },
      tooltip: { trigger:'axis', confine:true, renderMode:'richText' },
      xAxis: { type:'category', data:entries.map(e => e.date), axisTick:{show:false},
        axisLine: { lineStyle: { color:'#ccd7e5' } },
        axisLabel: { hideOverlap:true, formatter:(date:string) => weekly ? date.slice(5).replace('-','/') : date.slice(2).replace('-','.') } },
      yAxis: { type:'value', min:0, max:score ? 5 : 100, interval:score ? 1 : 25,
        splitLine:{lineStyle:{color:'#e5ebf4'}},axisLabel:{formatter: score ? '{value}점' : '{value}%'} },
      series: [{ name:metrics[metric].name, type:'line', symbol:'circle', symbolSize:8,
        itemStyle:{color}, lineStyle:{width:2.5}, areaStyle:{color,opacity:0.055},
        data: entries.map(({item}) => (item && measure(item,metric)) ?? '-'),
        tooltip:{valueFormatter:(v:unknown,i:number) => {
          const point = entries[i]?.item;
          return point && typeof v === 'number' ? format(v,metric) + '  (' + sampleText(point,metric) + ')' : '—';
        }},
      }],
    });
    const resize = new ResizeObserver(() => { if (node.clientWidth) chart.resize(); });
    resize.observe(node);
    return () => { resize.disconnect(); chart.dispose(); };
  }, [entries, metric, weekly]);
  return <div ref={ref} className="pp-trend-chart" role="img" aria-label={entries.map(({date,item}) =>
    date + ' ' + format(item ? measure(item,metric) : null,metric)).join(', ')} />;
}
