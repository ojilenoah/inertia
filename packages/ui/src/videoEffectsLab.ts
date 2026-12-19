import { amountAt, fxOpt, type Project, type SceneEffect, type SceneEffectKind } from "@moshion/engine";

export const VIDEO_LAB_EFFECTS: readonly SceneEffectKind[] = [
  "bodycam", "tiltShift", "anamorphicFlares", "crtTv", "screenTexture", "digitalArtifacts",
  "frameEcho", "halftone", "super8", "risograph", "rainOnLens",
];

export function hasActiveVideoLabEffect(project: Project, t: number) {
  return project.effects.some((effect) => VIDEO_LAB_EFFECTS.includes(effect.kind) && t >= effect.start && t < effect.end && amountAt(effect, t) > 0);
}

type LabState = {
  canvases: HTMLCanvasElement[];
  scratch: Map<string, HTMLCanvasElement>;
  temporal: Map<string, { lastTime: number; frames: HTMLCanvasElement[]; count: number; last?: HTMLCanvasElement }>;
  crtRenderer?: CrtGpuRenderer;
  crtUnavailable?: boolean;
  noise?: HTMLCanvasElement;
  grid1?: HTMLCanvasElement;
  grid2?: HTMLCanvasElement;
};

const states = new WeakMap<object, LabState>();
const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const value = <T extends number | string>(effect: SceneEffect, key: string) => fxOpt<T>(effect, key);

function seeded(seed: number) {
  let a = seed | 0;
  return () => {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let n = Math.imul(a ^ a >>> 15, 1 | a);
    n = n + Math.imul(n ^ n >>> 7, 61 | n) ^ n;
    return ((n ^ n >>> 14) >>> 0) / 4294967296;
  };
}

function makeCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  return canvas;
}

function stateFor(key: object, width: number, height: number): LabState {
  let state = states.get(key);
  if (!state) {
    state = { canvases: [], scratch: new Map(), temporal: new Map() };
    states.set(key, state);
  }
  for (let i = 0; i < 3; i++) {
    if (!state.canvases[i]) state.canvases[i] = makeCanvas(width, height);
    else if (state.canvases[i].width !== width || state.canvases[i].height !== height) {
      state.canvases[i].width = width; state.canvases[i].height = height;
    }
  }
  return state;
}

function scratch(state: LabState, key: string, width: number, height: number) {
  let canvas = state.scratch.get(key);
  if (!canvas) { canvas = makeCanvas(width, height); state.scratch.set(key, canvas); }
  else if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  return canvas;
}

function clearCanvas(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over"; ctx.filter = "none";
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  return ctx;
}

function resetTemporal(state: LabState, effect: SceneEffect, t: number, width: number, height: number) {
  let history = state.temporal.get(effect.id);
  if (!history) {
    history = { lastTime: t, frames: [], count: 0 };
    state.temporal.set(effect.id, history);
  } else if (t < history.lastTime - 1e-4 || t - history.lastTime > 0.5) {
    history.lastTime = t; history.frames = []; history.count = 0; history.last = undefined;
  }
  history.lastTime = t;
  for (const frame of history.frames) {
    if (frame.width !== width || frame.height !== height) { frame.width = width; frame.height = height; }
  }
  if (history.last && (history.last.width !== width || history.last.height !== height)) {
    history.last.width = width; history.last.height = height;
  }
  return history;
}

function blurCanvas(source: HTMLCanvasElement, state: LabState, key: string, factor: number) {
  const width = source.width, height = source.height;
  const small = scratch(state, `${key}-small`, Math.max(1, Math.ceil(width / factor)), Math.max(1, Math.ceil(height / factor)));
  const large = scratch(state, `${key}-large`, width, height);
  clearCanvas(small).drawImage(source, 0, 0, small.width, small.height);
  clearCanvas(large).drawImage(small, 0, 0, width, height);
  return large;
}

function vignette(ctx: CanvasRenderingContext2D, width: number, height: number, alpha: number) {
  const gradient = ctx.createRadialGradient(
    width / 2, height / 2, Math.min(width, height) * 0.35,
    width / 2, height / 2, Math.max(width, height) * 0.62,
  );
  gradient.addColorStop(0, "rgba(0,0,0,0)"); gradient.addColorStop(1, `rgba(0,0,0,${alpha})`);
  ctx.fillStyle = gradient; ctx.fillRect(0, 0, width, height);
}

function makeNoise(state: LabState) {
  if (state.noise) return state.noise;
  const canvas = makeCanvas(160, 160), ctx = canvas.getContext("2d")!, image = ctx.createImageData(160, 160), random = seeded(98017);
  for (let i = 0; i < image.data.length; i += 4) {
    const v = random() * 255;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = v; image.data[i + 3] = 255;
  }
  ctx.putImageData(image, 0, 0); state.noise = canvas;
  return canvas;
}

function addGrain(ctx: CanvasRenderingContext2D, state: LabState, width: number, height: number, alpha: number, seed: number) {
  if (alpha <= 0) return;
  const random = seeded(seed);
  ctx.save(); ctx.globalAlpha = alpha; ctx.globalCompositeOperation = "overlay";
  ctx.translate(Math.floor(random() * 160), Math.floor(random() * 160));
  ctx.fillStyle = ctx.createPattern(makeNoise(state), "repeat")!;
  ctx.fillRect(-160, -160, width + 320, height + 320); ctx.restore();
}

function text(ctx: CanvasRenderingContext2D, label: string, x: number, y: number, align: CanvasTextAlign = "left") {
  ctx.font = 'bold 15px "Courier New", monospace'; ctx.fillStyle = "#fff"; ctx.textAlign = align;
  ctx.fillText(label, x, y);
}

function drawBodycam(ctx: CanvasRenderingContext2D, source: HTMLCanvasElement, t: number, p: SceneEffect, state: LabState) {
  const { width: w, height: h } = source;
  const shake = value<number>(p, "shake"), sx = (Math.sin(t * 7.3) + Math.sin(t * 13.1) * 0.6) * shake;
  const sy = (Math.cos(t * 6.1) + Math.sin(t * 11.7) * 0.6) * shake * 0.7;
  ctx.save(); ctx.translate(w / 2 + sx, h / 2 + sy); ctx.scale(1.06, 1.06); ctx.translate(-w / 2, -h / 2); ctx.drawImage(source, 0, 0); ctx.restore();
  const hunting = Math.max(0, Math.sin(t * 1.3) * Math.sin(t * 0.7)) * value<number>(p, "hunt") * 2;
  if (hunting > 0) { ctx.globalAlpha = Math.min(1, hunting); ctx.drawImage(blurCanvas(source, state, "bodycam-blur", 5), 0, 0); ctx.globalAlpha = 1; }
  if (value<string>(p, "night") === "On") {
    ctx.globalCompositeOperation = "multiply"; ctx.fillStyle = "#6dff8f"; ctx.fillRect(0, 0, w, h); ctx.globalCompositeOperation = "source-over";
  }
  addGrain(ctx, state, w, h, value<number>(p, "noise"), Math.floor(t * 24));
  vignette(ctx, w, h, 0.55);
  const sec = Math.floor(t), unit = w / 640;
  ctx.save(); ctx.scale(unit, unit);
  text(ctx, `2026-12-12  21:${String(47 + Math.floor(t / 60)).slice(-2)}:${String(sec % 60).padStart(2, "0")}`, 20, 32);
  text(ctx, "UNIT 0412", 20, h / unit - 20);
  text(ctx, `00:${String(sec % 60).padStart(2, "0")}:${String(Math.floor(t % 1 * 30)).padStart(2, "0")}`, 620, h / unit - 20, "right");
  text(ctx, "REC", 620, 32, "right");
  if (Math.floor(t * 1.6) % 2 === 0) { ctx.fillStyle = "#e53935"; ctx.beginPath(); ctx.arc(578, 27, 7, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
}

function drawTiltShift(ctx: CanvasRenderingContext2D, source: HTMLCanvasElement, p: SceneEffect, state: LabState) {
  const { width: w, height: h } = source;
  const blurred = blurCanvas(source, state, "tilt-blur", value<number>(p, "blur"));
  const layer = scratch(state, "tilt-layer", w, h), g = clearCanvas(layer);
  g.drawImage(blurred, 0, 0);
  const pos = value<number>(p, "pos"), band = value<number>(p, "band");
  const c1 = clamp(pos - band * 1.6), c2 = clamp(pos - band * 0.5), c3 = clamp(pos + band * 0.5), c4 = clamp(pos + band * 1.6);
  const mask = g.createLinearGradient(0, 0, 0, h);
  mask.addColorStop(0, "rgba(0,0,0,0)"); mask.addColorStop(c1, "rgba(0,0,0,0)");
  mask.addColorStop(clamp(Math.max(c2, c1 + 0.001)), "rgba(0,0,0,1)");
  mask.addColorStop(clamp(Math.max(c3, c2 + 0.002)), "rgba(0,0,0,1)");
  mask.addColorStop(clamp(Math.max(c4, c3 + 0.003)), "rgba(0,0,0,0)"); mask.addColorStop(1, "rgba(0,0,0,0)");
  g.globalCompositeOperation = "destination-out"; g.fillStyle = mask; g.fillRect(0, 0, w, h);
  const composite = scratch(state, "tilt-composite", w, h), cg = clearCanvas(composite);
  cg.drawImage(source, 0, 0); cg.drawImage(layer, 0, 0);
  const graded = scratch(state, "tilt-grade", w, h), grade = clearCanvas(graded);
  grade.filter = `saturate(${value<number>(p, "sat")}) contrast(1.12)`; grade.drawImage(composite, 0, 0); grade.filter = "none";
  ctx.drawImage(graded, 0, 0);
}

function drawFlares(ctx: CanvasRenderingContext2D, source: HTMLCanvasElement, p: SceneEffect, state: LabState) {
  const { width: w, height: h } = source, sw = 160, sh = Math.max(1, Math.round(sw * h / w));
  const small = scratch(state, "flare-small", sw, sh), sc = clearCanvas(small);
  sc.drawImage(source, 0, 0, sw, sh);
  const image = sc.getImageData(0, 0, sw, sh), d = image.data, threshold = value<number>(p, "thr");
  for (let i = 0; i < d.length; i += 4) {
    const luma = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2];
    const v = luma > threshold ? (luma - threshold) / (255 - threshold) * 255 : 0;
    d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
  }
  sc.putImageData(image, 0, 0);
  const streak = scratch(state, "flare-streak", w, h), sg = clearCanvas(streak);
  sg.fillStyle = "#000"; sg.fillRect(0, 0, w, h);
  sg.globalCompositeOperation = "lighter";
  for (let i = -14; i <= 14; i++) {
    sg.globalAlpha = Math.pow(1 - Math.abs(i) / 15, 2) * 0.22;
    sg.drawImage(small, 0, 0, sw, sh, i * value<number>(p, "len") / 14, 0, w, h);
  }
  sg.globalAlpha = 1; sg.globalCompositeOperation = "multiply";
  sg.fillStyle = `hsl(${value<number>(p, "hue")},90%,62%)`; sg.fillRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0);
  ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = Math.min(1, value<number>(p, "int") * 1.3); ctx.drawImage(streak, 0, 0);
  ctx.globalAlpha = 0.5 * value<number>(p, "int"); ctx.drawImage(small, 0, 0, sw, sh, 0, 0, w, h);
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
  if (value<string>(p, "bars") === "On") {
    const bar = Math.max(0, (h - w / 2.39) / 2); ctx.fillStyle = "#000"; ctx.fillRect(0, 0, w, bar); ctx.fillRect(0, h - bar, w, bar);
  }
}

const CRT_VERTEX = `#version 300 es
in vec2 aPos;
void main() {
  gl_Position = vec4(aPos * 2.0 - 1.0, 0.0, 1.0);
}`;

const CRT_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uSource;
uniform vec2 uRes;
uniform float uTime, uStrength, uCurve, uSplit, uScan, uRoll, uFlicker, uNoise;
out vec4 outColor;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

vec3 sampleRgb(float x, float y) {
  vec2 uv = vec2((clamp(x, 0.0, uRes.x - 1.0) + 0.5) / uRes.x,
                 (clamp(y, 0.0, uRes.y - 1.0) + 0.5) / uRes.y);
  return texture(uSource, uv).rgb;
}

void main() {
  float x = gl_FragCoord.x;
  float y = uRes.y - gl_FragCoord.y;
  float u = x / uRes.x * 2.0 - 1.0;
  float v = y / uRes.y * 2.0 - 1.0;
  float sx = (u * (1.0 + uCurve * v * v) * 0.93 + 1.0) * 0.5 * uRes.x;
  float sy = (v * (1.0 + uCurve * u * u) * 0.93 + 1.0) * 0.5 * uRes.y;
  float xi = floor(clamp(sx, 0.0, uRes.x - 1.0) + 0.5);
  float yi = floor(clamp(sy, 0.0, uRes.y - 1.0) + 0.5);
  float frame = floor(uTime * 60.0);
  float rollPos = mod(uTime * 0.22, 1.5) - 0.25;
  float scan = mod(yi, 2.0) > 0.5 ? 1.0 - uScan * uStrength * 0.5 : 1.0;
  float roll = 1.0 + exp(-pow((yi / uRes.y - rollPos) * 12.0, 2.0)) * uRoll * uStrength * 0.5;
  float frameNoise = hash(vec2(frame, frame * 0.173));
  float flicker = 1.0 + (sin(uTime * 55.0) * 0.5 + frameNoise - 0.5) * uFlicker * uStrength * 0.06;
  float noise = (hash(vec2(x + frame * 17.0, y - frame * 31.0)) - 0.5) * uNoise * uStrength * 70.0 / 255.0;
  vec3 red = sampleRgb(xi + uSplit, yi);
  vec3 green = sampleRgb(xi, yi);
  vec3 blue = sampleRgb(xi - uSplit, yi);
  vec3 color = vec3(red.r, green.g, blue.b) * (scan * roll * flicker) + noise;
  float triad = mod(floor(x), 3.0);
  color.r *= triad == 0.0 ? 1.0 : 0.84;
  color.g *= triad == 1.0 ? 1.0 : 0.84;
  color.b *= triad == 2.0 ? 1.0 : 0.84;
  outColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}`;

function compileCrtShader(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("Could not create the CRT preview shader.");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader) ?? "Unknown shader compilation error.";
    gl.deleteShader(shader);
    throw new Error(`CRT preview shader compilation failed: ${message}`);
  }
  return shader;
}

class CrtGpuRenderer {
  readonly canvas = document.createElement("canvas");
  private readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly buffer: WebGLBuffer;
  private readonly texture: WebGLTexture;
  private readonly uniforms: Record<string, WebGLUniformLocation | null>;
  private textureSize = "";

  constructor() {
    const gl = this.canvas.getContext("webgl2", { alpha: false, antialias: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error("WebGL2 is unavailable for the CRT preview.");
    this.gl = gl;
    const program = gl.createProgram();
    if (!program) throw new Error("Could not create the CRT preview program.");
    const vertex = compileCrtShader(gl, gl.VERTEX_SHADER, CRT_VERTEX);
    const fragment = compileCrtShader(gl, gl.FRAGMENT_SHADER, CRT_FRAGMENT);
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const message = gl.getProgramInfoLog(program) ?? "Unknown program link error.";
      gl.deleteProgram(program);
      throw new Error(`CRT preview shader linking failed: ${message}`);
    }
    this.program = program;
    const vao = gl.createVertexArray();
    const buffer = gl.createBuffer();
    const texture = gl.createTexture();
    if (!vao || !buffer || !texture) throw new Error("Could not allocate CRT preview GPU resources.");
    this.vao = vao;
    this.buffer = buffer;
    this.texture = texture;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.uniforms = Object.fromEntries(
      ["uSource", "uRes", "uTime", "uStrength", "uCurve", "uSplit", "uScan", "uRoll", "uFlicker", "uNoise"]
        .map((name) => [name, gl.getUniformLocation(program, name)]),
    );
  }

  render(source: HTMLCanvasElement, t: number, p: SceneEffect, strength: number) {
    const gl = this.gl;
    const { width, height } = source;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.textureSize = "";
    }
    gl.viewport(0, 0, width, height);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    const size = `${width}x${height}`;
    if (this.textureSize !== size) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      this.textureSize = size;
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
    }
    gl.uniform1i(this.uniforms.uSource, 0);
    gl.uniform2f(this.uniforms.uRes, width, height);
    gl.uniform1f(this.uniforms.uTime, t);
    gl.uniform1f(this.uniforms.uStrength, strength);
    gl.uniform1f(this.uniforms.uCurve, value<number>(p, "curve") * strength);
    gl.uniform1f(this.uniforms.uSplit, value<number>(p, "rgb") * strength);
    gl.uniform1f(this.uniforms.uScan, value<number>(p, "scan"));
    gl.uniform1f(this.uniforms.uRoll, value<number>(p, "roll"));
    gl.uniform1f(this.uniforms.uFlicker, value<number>(p, "flick"));
    gl.uniform1f(this.uniforms.uNoise, value<number>(p, "noise"));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return this.canvas;
  }

  dispose() {
    const gl = this.gl;
    gl.deleteTexture(this.texture);
    gl.deleteVertexArray(this.vao);
    gl.deleteBuffer(this.buffer);
    gl.deleteProgram(this.program);
  }
}

function drawCrtCpu(ctx: CanvasRenderingContext2D, small: HTMLCanvasElement, source: HTMLCanvasElement, t: number, p: SceneEffect, strength: number) {
  const w = small.width, h = small.height, sc = small.getContext("2d")!;
  const input = sc.getImageData(0, 0, w, h).data, output = sc.createImageData(w, h), od = output.data;
  const random = seeded(Math.floor(t * 60) * 941 + 11), curve = value<number>(p, "curve") * strength, split = value<number>(p, "rgb") * strength;
  const rollPos = ((t * 0.22) % 1.5) - 0.25;
  const flicker = 1 + (Math.sin(t * 55) * 0.5 + random() - 0.5) * value<number>(p, "flick") * strength * 0.06;
  for (let y = 0; y < h; y++) {
    const v = y / h * 2 - 1, scan = y % 2 ? 1 - value<number>(p, "scan") * strength * 0.5 : 1;
    const roll = 1 + Math.exp(-Math.pow((y / h - rollPos) * 12, 2)) * value<number>(p, "roll") * strength * 0.5;
    for (let x = 0; x < w; x++) {
      const u = x / w * 2 - 1;
      const sx = (u * (1 + curve * v * v) * 0.93 + 1) / 2 * w;
      const sy = (v * (1 + curve * u * u) * 0.93 + 1) / 2 * h;
      const index = (y * w + x) * 4, yi = Math.round(clamp(sy, 0, h - 1));
      const xi = clamp(sx, 0, w - 1);
      od[index + 3] = 255;
      const noise = (random() - 0.5) * value<number>(p, "noise") * strength * 70;
      for (let channel = 0; channel < 3; channel++) {
        let xj = Math.round(xi + (1 - channel) * split);
        xj = clamp(xj, 0, w - 1);
        od[index + channel] = input[(yi * w + xj) * 4 + channel] * scan * roll * flicker * (x % 3 === channel ? 1 : 0.84) + noise;
      }
    }
  }
  sc.putImageData(output, 0, 0);
  ctx.drawImage(small, 0, 0, source.width, source.height);
  vignette(ctx, source.width, source.height, 0.5 * strength);
}

function drawCrt(ctx: CanvasRenderingContext2D, source: HTMLCanvasElement, t: number, p: SceneEffect, state: LabState) {
  const w = 480, h = Math.max(1, Math.round(w * source.height / source.width));
  const small = scratch(state, "crt-buffer", w, h), sc = clearCanvas(small);
  sc.drawImage(source, 0, 0, w, h);
  const strength = clamp(amountAt(p, t));
  if (!state.crtUnavailable) {
    try {
      state.crtRenderer ??= new CrtGpuRenderer();
      const processed = state.crtRenderer.render(small, t, p, strength);
      ctx.drawImage(processed, 0, 0, source.width, source.height);
      vignette(ctx, source.width, source.height, 0.5 * strength);
      return;
    } catch (error) {
      console.error("Could not render the CRT GPU preview; using the CPU renderer.", error);
      state.crtRenderer?.dispose();
      state.crtRenderer = undefined;
      state.crtUnavailable = true;
    }
  }
  drawCrtCpu(ctx, small, source, t, p, strength);
}

function makeGrid(state: LabState, size: number) {
  const key = size === 3 ? "grid1" : "grid2";
  const existing = size === 3 ? state.grid1 : state.grid2;
  if (existing) return existing;
  const canvas = makeCanvas(size, size), ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "rgba(0,0,0,.9)"; ctx.fillRect(0, 0, size, 1); ctx.fillRect(0, 0, 1, size);
  if (key === "grid1") state.grid1 = canvas; else state.grid2 = canvas;
  return canvas;
}

function tint(source: HTMLCanvasElement, color: string, state: LabState, key: string) {
  const canvas = scratch(state, key, source.width, source.height), ctx = clearCanvas(canvas);
  ctx.drawImage(source, 0, 0); ctx.globalCompositeOperation = "multiply"; ctx.fillStyle = color; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = "source-over"; return canvas;
}

function drawScreenTexture(ctx: CanvasRenderingContext2D, source: HTMLCanvasElement, t: number, p: SceneEffect, state: LabState) {
  const w = source.width, h = source.height, rgb = value<number>(p, "rgb");
  ctx.drawImage(source, 0, 0);
  if (rgb) {
    const red = tint(source, "#f00", state, "screen-red"), green = tint(source, "#0f0", state, "screen-green"), blue = tint(source, "#00f", state, "screen-blue");
    ctx.fillStyle = "#000"; ctx.fillRect(0, 0, w, h); ctx.globalCompositeOperation = "lighter";
    const offset = rgb * 1.2; ctx.drawImage(red, -offset, 0); ctx.drawImage(green, 0, 0); ctx.drawImage(blue, offset, 0);
    ctx.globalCompositeOperation = "source-over";
  }
  ctx.globalAlpha = value<number>(p, "grid") * 0.4; ctx.fillStyle = ctx.createPattern(makeGrid(state, 3), "repeat")!; ctx.fillRect(0, 0, w, h);
  const moire = value<number>(p, "moire");
  if (moire) {
    ctx.save(); ctx.translate(w / 2, h / 2); ctx.rotate(0.045); ctx.globalAlpha = moire * 0.34;
    ctx.fillStyle = ctx.createPattern(makeGrid(state, 4), "repeat")!; ctx.fillRect(-w, -h, 2 * w, 2 * h); ctx.restore();
  }
  ctx.globalAlpha = 1;
  const glare = value<number>(p, "glare"), gradient = ctx.createLinearGradient(0, 0, w * 0.7, h);
  gradient.addColorStop(0, `rgba(255,255,255,${glare * 0.3})`); gradient.addColorStop(0.5, "rgba(255,255,255,0)"); gradient.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gradient; ctx.fillRect(0, 0, w, h); ctx.fillStyle = `rgba(255,255,255,${glare * 0.06})`; ctx.fillRect(w * 0.62, 14, w * 0.3, h * 0.5);
  const y = ((t * 50) % (h + 120)) - 60, band = ctx.createLinearGradient(0, y, 0, y + 60);
  band.addColorStop(0, "rgba(0,0,0,0)"); band.addColorStop(0.5, `rgba(0,0,0,${value<number>(p, "band") * 0.4})`); band.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = band; ctx.fillRect(0, y, w, 60);
}

function drawDigitalArtifacts(ctx: CanvasRenderingContext2D, source: HTMLCanvasElement, t: number, p: SceneEffect, state: LabState) {
  const w = source.width, h = source.height, history = resetTemporal(state, p, t, w, h);
  const random = seeded(Math.floor(t * value<number>(p, "rate")) * 7919 + 3);
  if (history.last && random() < value<number>(p, "freeze") * 0.5) { ctx.drawImage(history.last, 0, 0); return; }
  ctx.drawImage(source, 0, 0);
  const count = Math.round(value<number>(p, "amt") * 14), scale = value<number>(p, "size");
  for (let i = 0; i < count; i++) {
    const x = random() * w, y = random() * h, width = (40 + random() * 220) * scale, height = (6 + random() * 50) * scale, mode = Math.floor(random() * 3);
    if (mode === 0) ctx.drawImage(source, x, y, width, height, x + (random() - 0.5) * 120 * value<number>(p, "amt"), y, width, height);
    else if (mode === 1) {
      const pw = Math.max(1, Math.round(width / 14)), ph = Math.max(1, Math.round(height / 14));
      const pixel = scratch(state, "digital-pixel", pw, ph), pg = clearCanvas(pixel);
      pg.drawImage(source, x, y, width, height, 0, 0, pw, ph);
      ctx.imageSmoothingEnabled = false; ctx.drawImage(pixel, 0, 0, pw, ph, x, y, width, height); ctx.imageSmoothingEnabled = true;
    } else ctx.drawImage(source, x, y, 2, height, x, y, width, height);
  }
  const offset = value<number>(p, "rgb") * (random() < 0.5 ? 1 : 0.25);
  if (offset > 0.3) {
    const red = tint(ctx.canvas, "#f00", state, "digital-red"), green = tint(ctx.canvas, "#0f0", state, "digital-green"), blue = tint(ctx.canvas, "#00f", state, "digital-blue");
    ctx.clearRect(0, 0, w, h); ctx.globalCompositeOperation = "lighter"; ctx.drawImage(red, -offset, 0); ctx.drawImage(green, 0, 0); ctx.drawImage(blue, offset, 0); ctx.globalCompositeOperation = "source-over";
  }
  if (!history.last) history.last = makeCanvas(w, h);
  clearCanvas(history.last).drawImage(ctx.canvas, 0, 0);
}

function drawFrameEcho(ctx: CanvasRenderingContext2D, source: HTMLCanvasElement, t: number, p: SceneEffect, state: LabState) {
  const history = resetTemporal(state, p, t, source.width, source.height);
  const index = history.count % 48;
  if (!history.frames[index]) history.frames[index] = makeCanvas(source.width, source.height);
  clearCanvas(history.frames[index]).drawImage(source, 0, 0);
  history.count++;
  ctx.drawImage(source, 0, 0);
  for (let k = value<number>(p, "n"); k >= 1; k--) {
    const j = history.count - 1 - k * value<number>(p, "gap");
    if (j < 0) continue;
    const frame = history.frames[j % 48]; if (!frame) continue;
    const alpha = value<number>(p, "fade") * (1 - (k - 1) / (value<number>(p, "n") + 1));
    if (value<string>(p, "mode") === "Soft ghost") {
      ctx.globalAlpha = alpha * 0.7; ctx.drawImage(frame, 0, 0); ctx.globalAlpha = 1;
    } else {
      const trail = scratch(state, "echo-trail", source.width, source.height), tg = clearCanvas(trail);
      tg.drawImage(source, 0, 0); tg.globalCompositeOperation = "difference"; tg.drawImage(frame, 0, 0);
      tg.globalCompositeOperation = "multiply"; tg.fillStyle = `hsl(${k * 48 + 180},95%,62%)`; tg.fillRect(0, 0, source.width, source.height);
      tg.globalCompositeOperation = "source-over"; ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = Math.min(1, alpha * 2.2); ctx.drawImage(trail, 0, 0);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
    }
  }
}

function drawHalftone(ctx: CanvasRenderingContext2D, source: HTMLCanvasElement, p: SceneEffect) {
  const w = source.width, h = source.height, image = source.getContext("2d")!.getImageData(0, 0, w, h).data;
  const papers: Record<string, string> = { Newsprint: "#d9d3c1", White: "#f7f5ef", Cream: "#efe6cf" };
  ctx.fillStyle = papers[value<string>(p, "paper")] ?? papers.Newsprint; ctx.fillRect(0, 0, w, h); ctx.globalCompositeOperation = "multiply";
  const cell = value<number>(p, "cell"), radius = Math.hypot(w, h) / 2 + cell, contrast = value<number>(p, "con"), mis = value<number>(p, "reg");
  const ct = (v: number) => clamp((v - 0.5) * contrast + 0.5);
  const black = (r: number, g: number, b: number) => 1 - Math.max(r, g, b);
  const screen = (angle: number, color: string, channel: (r: number, g: number, b: number) => number, ox: number, oy: number) => {
    const cos = Math.cos(angle), sin = Math.sin(angle); ctx.fillStyle = color; ctx.beginPath();
    for (let v = -radius; v < radius; v += cell) for (let u = -radius; u < radius; u += cell) {
      const x = u * cos - v * sin + w / 2 + ox, y = u * sin + v * cos + h / 2 + oy;
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const i = ((y | 0) * w + (x | 0)) * 4, r = cell * 0.62 * Math.sqrt(ct(channel(image[i] / 255, image[i + 1] / 255, image[i + 2] / 255)));
      if (r < 0.4) continue; ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2);
    }
    ctx.fill();
  };
  const mode = value<string>(p, "mode");
  if (mode === "CMYK color") {
    screen(0.26, "#00aeef", (r, g, b) => { const k = black(r, g, b); return k >= 0.99 ? 0 : (1 - r - k) / (1 - k); }, -mis, 0);
    screen(1.31, "#ec008c", (r, g, b) => { const k = black(r, g, b); return k >= 0.99 ? 0 : (1 - g - k) / (1 - k); }, mis, 0);
    screen(0, "#ffe900", (r, g, b) => { const k = black(r, g, b); return k >= 0.99 ? 0 : (1 - b - k) / (1 - k); }, 0, mis);
    screen(0.78, "#222", (r, g, b) => black(r, g, b) * 0.9, 0, -mis);
  } else screen(0.78, mode === "Newspaper" ? "#1a1612" : "#c0392b", (r, g, b) => 1 - (0.3 * r + 0.59 * g + 0.11 * b), 0, 0);
  ctx.globalCompositeOperation = "source-over";
}

function drawSuper8(ctx: CanvasRenderingContext2D, source: HTMLCanvasElement, t: number, p: SceneEffect, state: LabState) {
  const w = source.width, h = source.height, frame = Math.floor(t * 18), random = seeded(frame * 131 + 7);
  const weave = value<number>(p, "weave"), x = (random() - 0.5) * weave, y = (random() - 0.5) * weave * 1.4;
  ctx.save(); ctx.translate(w / 2 + x, h / 2 + y); ctx.scale(1.05, 1.05); ctx.translate(-w / 2, -h / 2); ctx.drawImage(source, 0, 0); ctx.restore();
  const warm = value<number>(p, "warm"); ctx.globalCompositeOperation = "multiply";
  ctx.fillStyle = `rgb(${255 - warm * 10},${255 - warm * 45},${255 - warm * 110})`; ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = "lighter"; ctx.fillStyle = `rgba(60,35,10,${warm * 0.18})`; ctx.fillRect(0, 0, w, h); ctx.globalCompositeOperation = "source-over";
  const flicker = (random() - 0.5) * value<number>(p, "flick") * 0.5;
  ctx.fillStyle = flicker > 0 ? `rgba(255,240,210,${flicker * 0.4})` : `rgba(0,0,0,${-flicker * 0.6})`; ctx.fillRect(0, 0, w, h);
  addGrain(ctx, state, w, h, 0.55, frame + 199);
  ctx.fillStyle = "rgba(240,235,220,.8)";
  const dust = value<number>(p, "dust");
  for (let i = 0, count = Math.round(dust * 14); i < count; i++) {
    ctx.beginPath(); ctx.arc(random() * w, random() * h, 0.6 + random() * 2.2, 0, Math.PI * 2); ctx.fill();
  }
  if (random() < dust * 0.5) { ctx.fillStyle = "rgba(255,250,235,.5)"; ctx.fillRect(random() * w, 0, 1, h); }
  const burn = value<number>(p, "burn"); vignette(ctx, w, h, 0.35 + burn * 0.55);
  if (burn && random() < 0.15 * burn) {
    const gx = random() < 0.5 ? 0 : w, gy = random() * h, gradient = ctx.createRadialGradient(gx, gy, 0, gx, gy, 140);
    gradient.addColorStop(0, "rgba(255,120,30,.55)"); gradient.addColorStop(1, "rgba(255,120,30,0)");
    ctx.fillStyle = gradient; ctx.fillRect(gx - 140, gy - 140, 280, 280);
  }
}

function drawRisograph(ctx: CanvasRenderingContext2D, source: HTMLCanvasElement, t: number, p: SceneEffect, state: LabState) {
  const w = 320, h = Math.max(1, Math.round(w * source.height / source.width));
  const small = scratch(state, "riso-small", w, h), sc = clearCanvas(small); sc.drawImage(source, 0, 0, w, h);
  const data = sc.getImageData(0, 0, w, h).data, random = seeded(Math.floor(t * 18) * 131 + 79);
  const a = scratch(state, "riso-a", w, h), b = scratch(state, "riso-b", w, h), ia = a.getContext("2d")!.createImageData(w, h), ib = b.getContext("2d")!.createImageData(w, h);
  const contrast = value<number>(p, "con"), grain = value<number>(p, "grain");
  for (let i = 0; i < data.length; i += 4) {
    const luma = (0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2]) / 255;
    const v = clamp((luma - 0.5) * contrast + 0.5), noise = random() * grain * 0.5;
    const alphaA = 255 * clamp(1 - v * 1.15 + noise * 0.3), alphaB = 255 * clamp(1 - clamp(v * 1.4 - 0.2) + noise * 0.3);
    ia.data[i + 3] = alphaA > 140 ? 255 : alphaA * 0.3; ib.data[i + 3] = alphaB > 140 ? 255 : alphaB * 0.3;
  }
  a.getContext("2d")!.putImageData(ia, 0, 0); b.getContext("2d")!.putImageData(ib, 0, 0);
  const colors: Record<string, string> = { Pink: "#ff48b0", Blue: "#0078bf", Yellow: "#ffe800", Green: "#00a95c" };
  ctx.fillStyle = "#f2ede1"; ctx.fillRect(0, 0, source.width, source.height); ctx.globalCompositeOperation = "multiply";
  const placeInk = (canvas: HTMLCanvasElement, color: string, x: number, y: number, key: string) => {
    const ink = scratch(state, key, source.width, source.height), ig = clearCanvas(ink);
    ig.imageSmoothingEnabled = false; ig.drawImage(canvas, 0, 0, source.width, source.height);
    ig.globalCompositeOperation = "source-in"; ig.fillStyle = colors[color] ?? colors.Pink; ig.fillRect(0, 0, source.width, source.height);
    ctx.drawImage(ink, x, y);
  };
  const registration = value<number>(p, "reg");
  placeInk(a, value<string>(p, "c1"), -registration / 2, 0, "riso-ink-a");
  placeInk(b, value<string>(p, "c2"), registration / 2, registration / 3, "riso-ink-b");
  ctx.globalCompositeOperation = "source-over"; addGrain(ctx, state, source.width, source.height, grain * 0.4, Math.floor(t * 18) + 531);
}

function drawRain(ctx: CanvasRenderingContext2D, source: HTMLCanvasElement, t: number, p: SceneEffect, state: LabState) {
  const w = source.width, h = source.height;
  ctx.drawImage(source, 0, 0);
  const blur = value<number>(p, "blur");
  if (blur) { ctx.globalAlpha = blur; ctx.drawImage(blurCanvas(source, state, "rain-blur", 6), 0, 0); ctx.globalAlpha = 1; }
  const random = seeded(11), sizeScale = w / 640;
  for (let i = 0; i < value<number>(p, "n"); i++) {
    const x = random() * w, y0 = random() * h, radius = value<number>(p, "size") * sizeScale * (0.4 + random() * 0.8);
    const slide = random() < 0.35 ? t * (10 + random() * 40) * value<number>(p, "rain") : 0, y = (y0 + slide) % h;
    ctx.save(); ctx.beginPath(); ctx.ellipse(x, y, radius * 0.8, radius, 0, 0, Math.PI * 2); ctx.clip();
    ctx.translate(x, y); ctx.scale(-1.6, -1.6); ctx.translate(-x, -y); ctx.drawImage(source, 0, 0); ctx.restore();
    ctx.strokeStyle = "rgba(255,255,255,.35)"; ctx.lineWidth = Math.max(1, sizeScale * 1.2); ctx.beginPath();
    ctx.ellipse(x, y, radius * 0.8, radius, 0, 0.6, 2.4); ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,.18)"; ctx.beginPath(); ctx.arc(x - radius * 0.25, y - radius * 0.35, radius * 0.18, 0, Math.PI * 2); ctx.fill();
  }
}

const processors: Partial<Record<SceneEffectKind, (ctx: CanvasRenderingContext2D, source: HTMLCanvasElement, t: number, effect: SceneEffect, state: LabState) => void>> = {
  bodycam: drawBodycam,
  tiltShift: (ctx, source, _t, p, state) => drawTiltShift(ctx, source, p, state),
  anamorphicFlares: (ctx, source, _t, p, state) => drawFlares(ctx, source, p, state),
  crtTv: drawCrt,
  screenTexture: drawScreenTexture,
  digitalArtifacts: drawDigitalArtifacts,
  frameEcho: (ctx, source, t, p, state) => drawFrameEcho(ctx, source, t, p, state),
  halftone: (ctx, source, _t, p) => drawHalftone(ctx, source, p),
  super8: drawSuper8,
  risograph: drawRisograph,
  rainOnLens: drawRain,
};

/** Apply the supplied Video Effects Lab looks to one fully composited frame. */
export function applyVideoLabLooks(out: HTMLCanvasElement, project: Project, t: number, session: object) {
  const active = project.effects.filter((effect) => VIDEO_LAB_EFFECTS.includes(effect.kind) && t >= effect.start && t < effect.end && amountAt(effect, t) > 0);
  if (!active.length) return;
  const width = 640, height = Math.max(1, Math.round(width * project.height / project.width));
  const state = stateFor(session, width, height);
  let sourceIndex = 0;
  const original = state.canvases[sourceIndex];
  clearCanvas(original).drawImage(out, 0, 0, width, height);
  for (const effect of active) {
    const process = processors[effect.kind];
    if (!process) continue;
    const source = state.canvases[sourceIndex];
    const outputIndex = (sourceIndex + 1) % state.canvases.length;
    const mixIndex = (sourceIndex + 2) % state.canvases.length;
    const processed = state.canvases[outputIndex], mixed = state.canvases[mixIndex];
    const ctx = clearCanvas(processed);
    process(ctx, source, t, effect, state);
    const blend = clearCanvas(mixed);
    blend.drawImage(source, 0, 0);
    blend.globalAlpha = effect.kind === "crtTv" ? 1 : clamp(amountAt(effect, t));
    blend.drawImage(processed, 0, 0); blend.globalAlpha = 1;
    sourceIndex = mixIndex;
  }
  const finalFrame = state.canvases[sourceIndex];
  const ctx = clearCanvas(out); ctx.drawImage(finalFrame, 0, 0, out.width, out.height);
}

export function disposeVideoLabLooks(session: object) {
  const state = states.get(session);
  state?.crtRenderer?.dispose();
  states.delete(session);
}
