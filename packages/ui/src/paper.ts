export interface PaperTextureOptions {
  seed: number;
  base: string;
  tooth: number;
  scale: number;
  fibers: number;
  speckle: number;
  mottle: number;
  light: number;
  strength: number;
}

export const PAPER_WASH_OPACITY = 0.22;

const cache = new Map<string, HTMLCanvasElement>();

/** Renders the paper material at a bounded resolution and scales it to the project frame. */
export function paperTextureCanvas(width: number, height: number, options: PaperTextureOptions): HTMLCanvasElement {
  const ratio = Math.min(1, 720 / Math.max(width, height));
  const W = Math.max(1, Math.round(width * ratio)), H = Math.max(1, Math.round(height * ratio));
  const key = `${W}x${H}|${JSON.stringify(options)}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not create the paper texture canvas context.");

  let state = options.seed >>> 0;
  const rnd = () => {
    state |= 0;
    state = state + 0x6d2b79f5 | 0;
    let value = Math.imul(state ^ state >>> 15, 1 | state);
    value = value + Math.imul(value ^ value >>> 7, 61 | value) ^ value;
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
  const h = new Float32Array(W * H), m = new Float32Array(W * H);
  const octave = (target: Float32Array, cell: number, amplitude: number) => {
    const gw = Math.ceil(W / cell) + 2, gh = Math.ceil(H / cell) + 2, grid = new Float32Array(gw * gh);
    for (let i = 0; i < grid.length; i++) grid[i] = rnd();
    for (let y = 0; y < H; y++) {
      const gy = y / cell, y0 = gy | 0, fy = gy - y0, sy = fy * fy * (3 - 2 * fy);
      for (let x = 0; x < W; x++) {
        const gx = x / cell, x0 = gx | 0, fx = gx - x0, sx = fx * fx * (3 - 2 * fx);
        const a = grid[y0 * gw + x0], b = grid[y0 * gw + x0 + 1];
        const c = grid[(y0 + 1) * gw + x0], d = grid[(y0 + 1) * gw + x0 + 1];
        target[y * W + x] += amplitude * ((a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy);
      }
    }
  };

  octave(h, 1.5 * options.scale, options.tooth);
  octave(h, 3 * options.scale, options.tooth * 0.8);
  octave(h, 7 * options.scale, options.tooth * 0.5);
  octave(m, 90, 1);
  octave(m, 26, 0.5);

  if (options.fibers > 0) {
    const fibers = document.createElement("canvas");
    fibers.width = W;
    fibers.height = H;
    const fiberCtx = fibers.getContext("2d");
    if (!fiberCtx) throw new Error("Could not create the paper fibers canvas context.");
    fiberCtx.fillStyle = "#808080";
    fiberCtx.fillRect(0, 0, W, H);
    fiberCtx.lineWidth = 0.7;
    const count = Math.round(W * H / 90 * options.fibers);
    for (let i = 0; i < count; i++) {
      const x = rnd() * W, y = rnd() * H, angle = rnd() * 6.28, length = 4 + rnd() * 14, curve = angle + (rnd() - 0.5);
      fiberCtx.strokeStyle = rnd() < 0.5 ? "rgba(255,255,255,.35)" : "rgba(0,0,0,.3)";
      fiberCtx.beginPath();
      fiberCtx.moveTo(x, y);
      fiberCtx.quadraticCurveTo(x + Math.cos(curve) * length * 0.6, y + Math.sin(curve) * length * 0.6, x + Math.cos(angle) * length, y + Math.sin(angle) * length);
      fiberCtx.stroke();
    }
    const fiberData = fiberCtx.getImageData(0, 0, W, H).data;
    for (let i = 0; i < W * H; i++) h[i] += (fiberData[i * 4] - 128) / 255 * options.fibers * 1.6;
  }

  const image = ctx.createImageData(W, H), data = image.data;
  const base = /^#[0-9a-f]{6}$/i.test(options.base) ? options.base : "#f3efe4";
  const hex = parseInt(base.slice(1), 16), R = hex >> 16, G = hex >> 8 & 255, B = hex & 255;
  const lx = Math.cos(options.light * Math.PI / 180), ly = Math.sin(options.light * Math.PI / 180);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    const xl = x > 0 ? i - 1 : i, xr = x < W - 1 ? i + 1 : i;
    const yu = y > 0 ? i - W : i, yd = y < H - 1 ? i + W : i;
    const dx = h[xr] - h[xl], dy = h[yd] - h[yu];
    let shade = 1 - (dx * lx + dy * ly) * options.strength * 0.3;
    shade *= 1 + (m[i] / 1.5 - 0.5) * options.mottle * 2;
    const nx = x / W - 0.5, ny = y / H - 0.5;
    shade *= 1 - (nx * nx + ny * ny) * 0.22;
    let r = R, g = G, b = B;
    if (rnd() < options.speckle * 0.0016) { shade *= 0.62; g *= 0.9; b *= 0.75; }
    data[i * 4] = Math.max(0, Math.min(255, r * shade));
    data[i * 4 + 1] = Math.max(0, Math.min(255, g * shade));
    data[i * 4 + 2] = Math.max(0, Math.min(255, b * shade));
    data[i * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);

  if (cache.size >= 24) cache.clear();
  cache.set(key, canvas);
  return canvas;
}
