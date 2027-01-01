import { useEffect, useEffectEvent, useRef } from 'react';
import { init, use as register, type ComposeOption, type ECharts } from 'echarts/core';
import { BarChart, LineChart, type BarSeriesOption, type LineSeriesOption } from 'echarts/charts';
import {
  DataZoomInsideComponent, DataZoomSliderComponent, GridComponent, TooltipComponent,
  type DataZoomComponentOption, type GridComponentOption, type TooltipComponentOption,
} from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import { usePortal } from './common';
import { cpcSeries, usageTitle, type cpcChartGroups, type ModelGroup } from './statistics-report';

register([BarChart, LineChart, GridComponent, TooltipComponent, DataZoomInsideComponent, DataZoomSliderComponent, SVGRenderer]);

type Groups = ReturnType<typeof cpcChartGroups>;
type Options = ComposeOption<BarSeriesOption | LineSeriesOption | GridComponentOption | TooltipComponentOption | DataZoomComponentOption>;
const perPage = 10;
const percentage = (value: unknown) => typeof value === 'number' ? value.toFixed(1) + '%' : '—';
const scoreText = (value: unknown) => typeof value === 'number' ? value.toFixed(2) + '점' : '—';

function options(groups: Groups, width: number, print: boolean): Options {
  const compact = width < 570;
  const slots = print ? groups.length : Math.max(2, Math.floor((width - (compact ? 86 : 124)) / 82));
  const scroll = groups.length > slots;
  const scores = cpcSeries(groups, 'score');
  const cited = cpcSeries(groups, 'citation');
  const used = cpcSeries(groups, 'usage');
  const codes = groups.map(g => g.cpc4);
  const labels = new Map(codes.map((code, i) => [code, scores[i]]));
  const size = print ? 10 : compact ? 12 : 13;
  const line = (key: 'citation' | 'usage'): LineSeriesOption => {
    const usage = key === 'usage';
    const color = usage ? '#007d6a' : '#235bcc';
    const data = usage ? used : cited;
    return {
      name: usage ? usageTitle : '인용률', type: 'line', yAxisIndex: 1, connectNulls: false,
      data: data.map((value, i) => {
        if (value == null) return '-';
        const other = (usage ? cited : used)[i];
        // Separate close labels, including coincident zero and 100% points.
        const below = other != null && other - value < 18 && (other > value || (usage && other === value));
        return { value, label: { position: below ? 'bottom' : 'top' } };
      }),
      showAllSymbol: true, symbol: usage ? 'diamond' : 'circle', symbolSize: usage ? 15 : 9,
      z: usage ? 3 : 4, lineStyle: { width: 2.5, type: usage ? 'dashed' : 'solid' },
      itemStyle: { color, borderColor: '#fff', borderWidth: 1.5 },
      label: {
        show: true, distance: 4, fontSize: size, fontWeight: 700, color,
        padding: [2, 3], borderRadius: 3, backgroundColor: 'rgba(255,255,255,.93)',
        formatter: p => percentage(p.value),
      },
      tooltip: { valueFormatter: percentage },
    };
  };
  const zoom = { startValue: 0, endValue: slots - 1, zoomLock: true, xAxisIndex: 0 };
  const low = used.some((v, i) => v != null && cited[i] != null && Math.min(v, cited[i]) < 12 && Math.abs(cited[i] - v) < 18);
  return {
    animation: false,
    textStyle: { fontFamily: '"Noto Sans KR Variable", sans-serif', color: '#475970', fontSize: size },
    grid: { left: compact ? 36 : 58, right: compact ? 50 : 66, top: 36, bottom: 62 + (low ? 20 : 0) + (scroll ? 28 : 0) },
    tooltip: {
      show: !print, trigger: 'axis', confine: true, renderMode: 'richText',
      axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(36,88,214,.055)' } },
    },
    xAxis: {
      type: 'category', data: codes, axisTick: { show: false }, axisLine: { lineStyle: { color: '#a5b5ce' } },
      axisLabel: {
        interval: 0, margin: low ? 31 : 11, color: '#2458d6', fontSize: size + 1, fontWeight: 700, lineHeight: 19,
        formatter: code => labels.get(code) == null ? code : code + '\n{score|' + scoreText(labels.get(code)) + '}',
        rich: { score: { color: '#6040a7', fontSize: size, fontWeight: 600, lineHeight: 18 } },
      },
    },
    yAxis: [
      { type: 'value', min: 0, max: 5, interval: 1, position: 'left',
        axisLabel: { formatter: '{value}점', color: '#6040a7', fontSize: size },
        splitLine: { lineStyle: { color: '#e5eaf3' } } },
      { type: 'value', min: 0, max: 100, interval: 20, position: 'right',
        axisLabel: { formatter: '{value}%', fontSize: size }, splitLine: { show: false } },
    ],
    dataZoom: scroll ? [
      { ...zoom, type: 'inside', moveOnMouseWheel: false, zoomOnMouseWheel: false, preventDefaultMouseMove: false },
      { ...zoom, type: 'slider', height: 10, bottom: 12, brushSelect: false, showDetail: false, showDataShadow: false,
        // Keep a draggable target even when hundreds of codes make the selected range only a few pixels wide.
        handleIcon: 'circle', handleSize: compact ? 22 : 16, handleStyle: { color: '#527cd9', borderColor: '#fff' },
        moveHandleSize: 0, borderColor: 'transparent', backgroundColor: '#eef2f8', fillerColor: '#9ab5ef' },
    ] : [],
    series: [
      { type: 'bar', name: '품질점수 평균', data: scores.map(v => v ?? '-'), barWidth: '48%', barMaxWidth: 70,
        itemStyle: { color: '#b8a5ee', borderRadius: [5, 5, 0, 0] }, tooltip: { valueFormatter: scoreText } },
      line('citation'), line('usage'),
    ],
  };
}

export default function CpcChart({ groups, openModels }: { groups: Groups; openModels: (group: ModelGroup) => void }) {
  const { busy } = usePortal();
  const host = useRef<HTMLDivElement>(null);
  const pages = useRef<HTMLDivElement>(null);
  const select = useEffectEvent((index: number) => {
    if (!busy && groups[index]) openModels({ kind: 'cpc', cpc4: groups[index].cpc4 });
  });

  useEffect(() => {
    const node = host.current!;
    const printArea = pages.current!;
    const chart = init(node, undefined, { renderer: 'svg' });
    let width = 0;
    let scrollable = false;
    const render = () => {
      if (!node.clientWidth || width === node.clientWidth) return;
      width = node.clientWidth;
      chart.resize();
      const config = options(groups, width, false);
      scrollable = Array.isArray(config.dataZoom) && config.dataZoom.length > 0;
      chart.setOption(config, true);
    };
    render();
    const observer = new ResizeObserver(render);
    observer.observe(node);
    chart.getZr().on('click', ({ offsetX, offsetY }) => {
      if (scrollable && offsetY > chart.getHeight() - 34) return;
      if (!chart.containPixel({ gridIndex: 0 }, [offsetX, chart.getHeight() / 2])) return;
      const index = chart.convertFromPixel({ xAxisIndex: 0 }, offsetX);
      if (typeof index === 'number') select(index);
    });

    // Render the complete set for printing without a slider or a screen-width crop.
    const copies: ECharts[] = [];
    const clear = () => {
      copies.splice(0).forEach(c => c.dispose());
      printArea.replaceChildren();
    };
    const print = () => {
      if (copies.length) return;
      for (let i = 0; i < groups.length; i += perPage) {
        const page = printArea.appendChild(document.createElement('div'));
        const copy = init(page, undefined, { renderer: 'svg', width: 660, height: 280 });
        copy.setOption(options(groups.slice(i, i + perPage), 660, true));
        page.querySelector('svg')?.setAttribute('viewBox', '0 0 660 280');
        copies.push(copy);
      }
    };
    const media = window.matchMedia('print');
    const onChange = () => media.matches ? print() : clear();
    window.addEventListener('beforeprint', print);
    window.addEventListener('afterprint', clear);
    media.addEventListener('change', onChange);
    if (media.matches) print();
    return () => {
      observer.disconnect();
      window.removeEventListener('beforeprint', print);
      window.removeEventListener('afterprint', clear);
      media.removeEventListener('change', onChange);
      clear();
      chart.dispose();
    };
  }, [groups]);

  return <>
    <div ref={host} className="pp-cpc-plot" aria-hidden="true" />
    <div className="pp-cpc-keys">
      {groups.map(({ cpc4, points }) => <button key={cpc4} disabled={busy} type="button"
        onClick={() => openModels({ kind: 'cpc', cpc4 })}>
        {[cpc4, ...points.map(p => p.title + ' ' + p.value), 'AI 모델별 통계 보기'].join(', ')}
      </button>)}
    </div>
    <div ref={pages} className="pp-cpc-print" aria-hidden="true" />
  </>;
}
