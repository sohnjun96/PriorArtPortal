import { memo, useEffect, useRef, useState } from 'react';
import { ProcessorDrawing } from './login-drawings';
import { prepareGlobe } from './login-globe';

const bands = [
  ['#6687ff', '#6758fb', '#3997ff'],
  ['#63f3ff', '#2386ff', '#8bcfff'],
];

// Moving cross-sections twist the strands into ribbons. Sample the light
// positions on those same curves so each point follows its strand.
function paint(ctx: CanvasRenderingContext2D, width: number, height: number, time: number) {
  ctx.clearRect(0, 0, width, height);
  ctx.globalCompositeOperation = 'lighter';
  const steps = Math.ceil(width / 10);
  const count = width < 700 ? 22 : 40;
  const section = new Float32Array((steps + 1) * 3);
  for (const [layer, colors] of bands.entries()) {
    const gradient = ctx.createLinearGradient(0, 0, width, 0);
    colors.forEach((color, i) => gradient.addColorStop(i / 2, color));
    ctx.strokeStyle = gradient;
    ctx.fillStyle = gradient;
    const phase = Math.sin(time * .37 + layer * 2);
    for (let i = 0; i <= steps; i++) {
      const x = i / steps;
      const angle = x * 8.7 + phase * .55;
      section[3 * i] = layer ? .49 - .17 * Math.cos(angle - 1.4) : .64 + .15 * Math.cos(angle + .1);
      section[3 * i + 1] = .22 * Math.sin(10 * x - 1.65 + .65 * Math.sin(.44 * time - x * 5 + layer));
      section[3 * i + 2] = .085 * Math.cos(angle * 1.6 + layer + time * .33);
    }
    for (let j = 0; j <= count; j++) {
      const depth = j / count * 2 - 1;
      const glow = Math.exp(-18 * (depth - .54 * Math.sin(time * .52 + layer)) ** 2);
      const light = ((time * .042 + .618 * j + .14 * layer) % 1) * steps;
      let previous = 0;
      let lightY = 0;
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const y = (section[3 * i] + depth * section[3 * i + 1] + depth * depth * section[3 * i + 2]) * height;
        ctx.lineTo(i * width / steps, y);
        if (i > light && i <= light + 1) lightY = y + (previous - y) * (i - light);
        previous = y;
      }
      ctx.globalAlpha = (layer ? .16 : .12) + glow * .23;
      ctx.lineWidth = .75 + glow * .45;
      ctx.stroke();
      if (j % 3 === 0) {
        const x = width * light / steps;
        const radius = 1 + .65 * Math.cos(time + j) ** 2;
        for (const scale of [6, 3, 1]) {
          ctx.globalAlpha = .9 / (scale * scale);
          ctx.beginPath();
          ctx.arc(x, lightY, radius * scale, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }
}

function LoginBackground() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const globe = useRef<HTMLCanvasElement>(null);
  const elapsed = useRef(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const node = canvas.current;
    const earth = globe.current;
    const ctx = node?.getContext('2d');
    if (!node || !ctx || !earth) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    let last = 0;
    let width = 0;
    let height = 0;
    let drawGlobe: ReturnType<typeof prepareGlobe>;
    const draw = () => {
      paint(ctx, width, height, elapsed.current);
      drawGlobe?.(elapsed.current);
    };
    const animate = (now: number) => {
      frame = requestAnimationFrame(animate);
      if (now - last < 1000 / 30 - 1) return;
      elapsed.current += last ? Math.min(now - last, 100) / 1000 : 0;
      last = now;
      draw();
    };
    const redraw = () => {
      cancelAnimationFrame(frame);
      last = 0;
      if (document.hidden) return;
      width = node.clientWidth;
      height = node.clientHeight;
      if (!width || !height) return;
      // Bound the backing buffer on high-resolution monitors.
      const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(1_900_000 / (width * height)));
      node.width = Math.round(width * ratio);
      node.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      drawGlobe = prepareGlobe(earth);
      draw();
      if (!paused && !reduced.matches) frame = requestAnimationFrame(animate);
    };
    const observer = new ResizeObserver(redraw);
    observer.observe(node);
    observer.observe(earth);
    reduced.addEventListener('change', redraw);
    document.addEventListener('visibilitychange', redraw);
    redraw();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      reduced.removeEventListener('change', redraw);
      document.removeEventListener('visibilitychange', redraw);
    };
  }, [paused]);

  const label = paused ? '배경 애니메이션 재생' : '배경 애니메이션 일시정지';
  return <>
    <div className="pp-login-art" data-paused={paused} aria-hidden="true" inert>
      <ProcessorDrawing />
      <canvas ref={globe} className="pp-login-globe" />
      <canvas ref={canvas} className="pp-login-ribbons" />
    </div>
    <button className="pp-motion" type="button" aria-label={label} title={label} onClick={() => setPaused(!paused)}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
        <path d={paused ? 'M6 4 20 12 6 20Z' : 'M6 4H10V20H6ZM14 4H18V20H14Z'} />
      </svg>
    </button>
  </>;
}

export default memo(LoginBackground);
