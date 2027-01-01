import rows from './login-globe-land.json';

const rad = Math.PI / 180;
const sinTilt = Math.sin(22 * rad);
const cosTilt = Math.cos(22 * rad);
const colors = ['#358ba9', '#39bfc6', '#5be4cf'];
type Point = [number, number, number];

function point(longitude: number, latitude: number): Point {
  const r = Math.cos(latitude * rad);
  return [r * Math.sin(longitude * rad), Math.sin(latitude * rad), r * Math.cos(longitude * rad)];
}

function geometry() {
  // Natural Earth land dots from PatentArcade.html. Each latitude stores pairs
  // of start and end (exclusive) indices on its equal-spacing longitude grid.
  const land: Point[] = [];
  for (const [latitude, ...runs] of rows) {
    const step = 1.1 / Math.cos(latitude * rad);
    for (let i = 0; i < runs.length; i += 2) {
      for (let j = runs[i]; j < runs[i + 1]; j++) land.push(point(-180 + j * step, latitude));
    }
  }
  const grid: Point[][] = [];
  for (let lat = -75; lat <= 75; lat += 15) {
    grid.push(Array.from({ length: 181 }, (_, i) => point(i * 2 - 180, lat)));
  }
  for (let lon = 0; lon < 360; lon += 30) {
    grid.push(Array.from({ length: 181 }, (_, i) => point(lon, i - 90)));
  }
  return { land, grid };
}

let sphere: ReturnType<typeof geometry> | undefined;

// Use the background's clock so pausing or hiding the page stops all motion.
export function prepareGlobe(canvas: HTMLCanvasElement) {
  const width = canvas.clientWidth;
  if (!width) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { land, grid } = sphere ??= geometry();
  const size = Math.round(width * Math.min(window.devicePixelRatio || 1, 2));
  canvas.width = canvas.height = size;
  ctx.setTransform(size / width, 0, 0, size / width, size / 2, size / 2);
  const r = width / 2.72;
  const dot = Math.max(.65, r * .006);
  const glow = ctx.createRadialGradient(0, 0, r * .95, 0, 0, r * 1.36);
  glow.addColorStop(0, '#1cafff59');
  glow.addColorStop(1, '#165fee00');
  const ocean = ctx.createRadialGradient(-r * .27, -r * .4, 0, 0, 0, r);
  ocean.addColorStop(0, '#164f75');
  ocean.addColorStop(.62, '#0a3059');
  ocean.addColorStop(.95, '#071d42');
  ocean.addColorStop(1, '#10507c');

  return (time: number) => {
    const longitude = (112 + time * 2.2) * rad;
    const sin = Math.sin(longitude);
    const cos = Math.cos(longitude);
    ctx.clearRect(-width / 2, -width / 2, width, width);
    ctx.fillStyle = glow;
    ctx.fillRect(-width / 2, -width / 2, width, width);
    ctx.fillStyle = ocean;
    ctx.strokeStyle = '#5ddfff';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Rotate about the polar axis, then tilt towards the viewer. Break each
    // grid line where it crosses the rim rather than drawing across the far side.
    ctx.lineWidth = .8;
    ctx.strokeStyle = '#79d8ff29';
    ctx.beginPath();
    for (const line of grid) {
      let visible = false;
      for (const [x, y, z] of line) {
        const forward = x * sin + z * cos;
        if (y * sinTilt + forward * cosTilt < 0) {
          visible = false;
          continue;
        }
        const left = r * (x * cos - z * sin);
        const top = r * (forward * sinTilt - y * cosTilt);
        if (visible) ctx.lineTo(left, top);
        else ctx.moveTo(left, top);
        visible = true;
      }
    }
    ctx.stroke();

    const paths = colors.map(() => new Path2D());
    for (const [x, y, z] of land) {
      const forward = x * sin + z * cos;
      const depth = y * sinTilt + forward * cosTilt;
      if (depth <= 0) continue;
      const path = paths[Math.min(2, Math.floor(depth * 3))];
      const left = r * (x * cos - z * sin);
      const top = r * (forward * sinTilt - y * cosTilt);
      path.moveTo(left + dot, top);
      path.arc(left, top, dot, 0, Math.PI * 2);
    }
    paths.forEach((path, i) => {
      ctx.fillStyle = colors[i];
      ctx.fill(path);
    });
  };
}
