import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { init, use as register, type ComposeOption } from 'echarts/core';
import { BarChart, type BarSeriesOption } from 'echarts/charts';
import { GridComponent, TooltipComponent, type GridComponentOption, type TooltipComponentOption } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import { countText, percent, rateText } from './statistics-report';

register([BarChart, GridComponent, TooltipComponent, SVGRenderer]);

type Segment = {
  key: string; label: string; value: number;
  action: { 'aria-label': string; disabled: boolean; onClick: () => void };
};
type Options = ComposeOption<BarSeriesOption | GridComponentOption | TooltipComponentOption>;

export default function DistributionChart({ name, segments }: { name: string; segments: Segment[] }) {
  const host = useRef<HTMLDivElement>(null);
  const keys = useRef<HTMLDivElement>(null);
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  const [outside, setOutside] = useState<string[]>([]);
  const select = useEffectEvent((index: number) => {
    const action = segments[index]?.action;
    if (action && !action.disabled) action.onClick();
  });

  // Read the same palette as the legend. Only labels that fit go inside the bar.
  const options = useEffectEvent((width: number): Options => {
    const narrow: string[] = [];
    const series = segments.map(({ key, label, value }, index): BarSeriesOption => {
      const style = getComputedStyle(keys.current!.children[index]);
      const color = style.getPropertyValue('--outcome').trim();
      const text = style.getPropertyValue('--on-outcome').trim() || '#fff';
      const share = percent(value, total);
      const count = '(' + countText(value) + ')';
      const space = width * value / total;
      const minimum = 10 + share.length * 9 + count.length * 8;
      if (value && space < minimum) narrow.push(key);
      const title = space >= minimum + label.length * 15 + 8 ? label + '  ' : '';
      return {
        name: label, type: 'bar', stack: 'distribution', data: [value], barWidth: '100%',
        itemStyle: { color }, emphasis: { itemStyle: { opacity: 0.85 } },
        label: {
          show: !!value && space >= minimum, position: 'inside', color: text, fontSize: 13, fontWeight: 500,
          formatter: title + '{share|' + share + '} ' + count,
          rich: { share: { fontSize: 16, fontWeight: 700, color: text } },
        },
      };
    });
    setOutside(previous => previous.join() === narrow.join() ? previous : narrow);
    return {
      animation: false, textStyle: { fontFamily: '"Noto Sans KR Variable", sans-serif' },
      grid: { top: 0, bottom: 0, left: 0, right: 0 },
      xAxis: { type: 'value', min: 0, max: total, show: false },
      yAxis: { type: 'category', data: [name + ' · ' + countText(total)], show: false },
      tooltip: {
        trigger: 'axis', axisPointer: { type: 'none', triggerEmphasis: false }, appendTo: 'body',
        transitionDuration: 0, hideDelay: 0, valueFormatter: value => rateText(Number(value), total),
      },
      series,
    };
  });

  const signature = segments.map(s => s.key + '=' + s.value).join();
  useEffect(() => {
    const node = host.current!;
    const chart = init(node, undefined, { renderer: 'svg' });
    let width = 0;
    const draw = () => {
      if (!node.clientWidth || width === node.clientWidth) return;
      width = node.clientWidth;
      chart.resize();
      chart.setOption(options(width), true);
      // Let the printed SVG scale to the page independently of the screen width.
      const svg = node.querySelector('svg');
      svg?.setAttribute('viewBox', '0 0 ' + chart.getWidth() + ' ' + chart.getHeight());
      svg?.setAttribute('preserveAspectRatio', 'none');
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(node);
    chart.on('click', event => {
      if (event.seriesIndex !== undefined) {
        chart.dispatchAction({ type: 'hideTip' });
        select(event.seriesIndex);
      }
    });
    return () => {
      observer.disconnect();
      chart.dispose();
    };
  }, [name, signature]);

  return <div role="group" aria-label={name + ' 분포'}>
    <div className="pp-dist-stack" ref={host} aria-hidden="true" />
    <div ref={keys} className="pp-dist-overflow">
      {segments.map(({ key, label, value, action }) =>
        <button key={key} type="button" {...action} aria-haspopup="dialog" hidden={!value}
          data-segment={key} data-inline={!outside.includes(key)}>
          {label} <strong>{percent(value, total)}</strong> ({countText(value)})
        </button>)}
    </div>
  </div>;
}
