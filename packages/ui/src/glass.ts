export type GlassShape = {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  radius: number;
  ellipse: boolean;
  refraction: number;
  bevel: number;
  aberration: number;
  tintAmount: number;
  tint: string;
  magnify: number;
  rimLight: number;
  highlight: number;
  edge: number;
  mask?: HTMLCanvasElement;
  amount: number;
};

const vertex = `#version 300 es
in vec2 aPos;
uniform vec2 uRes;
uniform vec2 uBoxMin;
uniform vec2 uBoxSize;
void main() {
  vec2 px = uBoxMin + aPos * uBoxSize;
  gl_Position = vec4(px.x / uRes.x * 2.0 - 1.0, 1.0 - px.y / uRes.y * 2.0, 0.0, 1.0);
}`;

const fragment = `#version 300 es
precision highp float;
uniform sampler2D uBackdrop;
uniform sampler2D uMask;
uniform vec2 uRes, uCenter, uHalf, uLight;
uniform float uAngle, uRadius, uRefraction, uBevel, uAberration, uTintAmount, uMagnify, uRimLight, uHighlight, uEdge, uOpacity, uMaskLod;
uniform vec3 uTint;
uniform int uShape, uUseMask;
out vec4 outColor;

vec2 toLocal(vec2 v) {
  float c = cos(uAngle), s = sin(uAngle);
  return vec2(c * v.x + s * v.y, -s * v.x + c * v.y);
}
vec2 toWorld(vec2 v) {
  float c = cos(uAngle), s = sin(uAngle);
  return vec2(c * v.x - s * v.y, s * v.x + c * v.y);
}
float sdShape(vec2 q) {
  if (uShape == 1) {
    vec2 r = uHalf;
    float k0 = length(q / r);
    float k1 = length(q / (r * r));
    return k1 < 1e-6 ? -min(r.x, r.y) : k0 * (k0 - 1.0) / k1;
  }
  vec2 d = abs(q) - uHalf + uRadius;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - uRadius;
}
vec2 toUV(vec2 p) {
  return vec2(p.x, uRes.y - p.y) / uRes;
}
vec3 sampleBackdrop(vec2 p) {
  return textureLod(uBackdrop, toUV(p), 0.0).rgb;
}
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 rel = p - uCenter;
  float t, coverage, edgeLine;
  vec2 g;
  if (uUseMask == 1) {
    vec2 uv = toUV(p);
    coverage = textureLod(uMask, uv, 0.0).a;
    if (coverage < 0.004) discard;
    float s = max(1.0, exp2(uMaskLod) * 0.5);
    vec2 st = vec2(s) / uRes;
    float hc = textureLod(uMask, uv, uMaskLod).a;
    float hx = textureLod(uMask, uv + vec2(st.x, 0.0), uMaskLod).a - textureLod(uMask, uv - vec2(st.x, 0.0), uMaskLod).a;
    float hy = textureLod(uMask, uv + vec2(0.0, st.y), uMaskLod).a - textureLod(uMask, uv - vec2(0.0, st.y), uMaskLod).a;
    vec2 outward = vec2(-hx, hy);
    g = outward / (length(outward) + 1e-6);
    t = clamp((hc - 0.5) * 2.0, 0.0, 1.0);
    edgeLine = 4.0 * coverage * (1.0 - coverage);
  } else {
    vec2 q = toLocal(rel);
    float d = sdShape(q);
    if (d > 1.5) discard;
    vec2 e = vec2(1.0, 0.0);
    vec2 gr = vec2(sdShape(q + e.xy) - sdShape(q - e.xy), sdShape(q + e.yx) - sdShape(q - e.yx));
    g = toWorld(gr / (length(gr) + 1e-6));
    t = clamp(-d / uBevel, 0.0, 1.0);
    coverage = 1.0 - smoothstep(-0.75, 0.75, d);
    edgeLine = 1.0 - smoothstep(0.0, 2.0, abs(d + 1.0));
  }
  float k = pow(1.0 - t, 2.0);
  float magnifyMix = smoothstep(0.0, 1.0, t);
  vec2 base = p - rel * (1.0 - 1.0 / max(1.0, uMagnify)) * magnifyMix;
  vec2 off = g * k * uRefraction;
  vec3 col;
  col.r = sampleBackdrop(base + off * (1.0 + uAberration)).r;
  col.g = sampleBackdrop(base + off).g;
  col.b = sampleBackdrop(base + off * (1.0 - uAberration)).b;
  col = mix(col, uTint, uTintAmount);
  float edgeZone = 1.0 - t;
  col += vec3(pow(edgeZone, 3.0) * uRimLight);
  vec2 light = normalize(uLight);
  float s1 = max(dot(g, light), 0.0);
  float s2 = max(dot(g, -light), 0.0);
  col += vec3((pow(s1, 3.0) + 0.35 * pow(s2, 3.0)) * pow(edgeZone, 2.0) * uHighlight);
  col += vec3(edgeLine) * uEdge;
  float alpha = coverage * uOpacity;
  outColor = vec4(clamp(col, 0.0, 1.0) * alpha, alpha);
}`;

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("Could not create the Liquid Glass shader.");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader) ?? "Unknown shader compilation error.";
    gl.deleteShader(shader);
    throw new Error(`Liquid Glass shader compilation failed: ${message}`);
  }
  return shader;
}

function tintRgb(value: string): [number, number, number] {
  let rgb = tintCache.get(value);
  if (!rgb) {
    const match = /^#([0-9a-f]{6})$/i.exec(value);
    rgb = match
      ? ([0, 2, 4].map((offset) => parseInt(match[1].slice(offset, offset + 2), 16) / 255) as [number, number, number])
      : [1, 1, 1];
    tintCache.set(value, rgb);
  }
  return rgb;
}

const tintCache = new Map<string, [number, number, number]>();
const UNIFORM_NAMES = [
  "uBackdrop", "uMask", "uRes", "uBoxMin", "uBoxSize", "uCenter", "uHalf", "uLight", "uAngle", "uRadius",
  "uRefraction", "uBevel", "uAberration", "uTintAmount", "uMagnify", "uRimLight", "uHighlight",
  "uEdge", "uOpacity", "uMaskLod", "uTint", "uShape", "uUseMask",
] as const;

export class GlassCompositor {
  private readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly buffer: WebGLBuffer;
  private readonly backdrop: WebGLTexture;
  private readonly mask: WebGLTexture;
  private readonly u: Record<string, WebGLUniformLocation | null> = {};
  private backdropSize = "";
  private maskSize = "";
  private sourceReady = false;
  private disposed = false;
  // The framebuffer is fully cleared every render, so prior bounds are unnecessary.
  bounds: GlassBounds | null = null;

  constructor(readonly canvas: HTMLCanvasElement = document.createElement("canvas")) {
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    if (!gl) throw new Error("Liquid Glass requires WebGL 2, which is not available in this preview.");
    this.gl = gl;
    const program = gl.createProgram();
    if (!program) throw new Error("Could not create the Liquid Glass program.");
    const vs = compile(gl, gl.VERTEX_SHADER, vertex);
    const fs = compile(gl, gl.FRAGMENT_SHADER, fragment);
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const message = gl.getProgramInfoLog(program) ?? "Unknown program link error.";
      gl.deleteProgram(program);
      throw new Error(`Liquid Glass shader linking failed: ${message}`);
    }
    this.program = program;
    for (const name of UNIFORM_NAMES) this.u[name] = gl.getUniformLocation(program, name);
    const vao = gl.createVertexArray();
    const buffer = gl.createBuffer();
    const backdrop = gl.createTexture();
    const mask = gl.createTexture();
    if (!vao || !buffer || !backdrop || !mask) throw new Error("Could not allocate Liquid Glass GPU resources.");
    this.vao = vao;
    this.buffer = buffer;
    this.backdrop = backdrop;
    this.mask = mask;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, backdrop);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.bindTexture(gl.TEXTURE_2D, mask);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  render(source: HTMLCanvasElement, shape: GlassShape, updateBackdrop = true): HTMLCanvasElement {
    if (this.disposed) throw new Error("The Liquid Glass compositor has been disposed.");
    const gl = this.gl;
    const { width, height } = source;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindVertexArray(this.vao);
    gl.useProgram(this.program);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.backdrop);
    if (updateBackdrop || !this.sourceReady) {
      const size = `${width}x${height}`;
      if (this.backdropSize !== size) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        this.backdropSize = size;
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
      }
      this.sourceReady = true;
    }
    const u = this.u;
    gl.uniform1i(u.uBackdrop, 0);
    gl.uniform2f(u.uRes, width, height);

    const scaleX = width / source.width, scaleY = height / source.height;
    const hx = shape.width * scaleX / 2, hy = shape.height * scaleY / 2;
    const refraction = shape.refraction * Math.min(scaleX, scaleY);
    const bevel = Math.max(1, Math.min(shape.bevel * Math.min(scaleX, scaleY), Math.min(hx, hy)));
    const cos = Math.abs(Math.cos(shape.rotation)), sin = Math.abs(Math.sin(shape.rotation));
    const reachX = cos * hx + sin * hy + 2;
    const reachY = sin * hx + cos * hy + 2;
    const centerX = shape.x * scaleX, centerY = shape.y * scaleY;
    const left = Math.max(0, Math.floor(centerX - reachX));
    const top = Math.max(0, Math.floor(centerY - reachY));
    const right = Math.min(width, Math.ceil(centerX + reachX));
    const bottom = Math.min(height, Math.ceil(centerY + reachY));
    const bounds = right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null;
    this.bounds = bounds;
    if (!bounds) {
      gl.bindVertexArray(null);
      gl.bindTexture(gl.TEXTURE_2D, null);
      return this.canvas;
    }

    gl.uniform2f(u.uCenter, shape.x * scaleX, shape.y * scaleY);
    gl.uniform2f(u.uHalf, hx, hy);
    gl.uniform2f(u.uLight, -0.6, -0.8);
    gl.uniform1f(u.uAngle, shape.rotation);
    gl.uniform1f(u.uRadius, Math.max(0, Math.min(shape.radius * Math.min(scaleX, scaleY), hx, hy)));
    gl.uniform1i(u.uShape, shape.ellipse ? 1 : 0);
    gl.uniform1f(u.uRefraction, refraction);
    gl.uniform1f(u.uBevel, bevel);
    gl.uniform1f(u.uAberration, shape.aberration);
    gl.uniform1f(u.uTintAmount, shape.tintAmount);
    gl.uniform1f(u.uMagnify, Math.max(1, shape.magnify));
    gl.uniform1f(u.uRimLight, shape.rimLight);
    gl.uniform1f(u.uHighlight, shape.highlight);
    gl.uniform1f(u.uEdge, shape.edge);
    gl.uniform1f(u.uOpacity, shape.amount);
    gl.uniform3fv(u.uTint, tintRgb(shape.tint));
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.mask);
    gl.uniform1i(u.uMask, 1);
    if (shape.mask) {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      const maskSize = `${shape.mask.width}x${shape.mask.height}`;
      if (this.maskSize !== maskSize) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, shape.mask);
        this.maskSize = maskSize;
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, shape.mask);
      }
      gl.generateMipmap(gl.TEXTURE_2D);
      const maxLod = Math.floor(Math.log2(Math.max(shape.mask.width, shape.mask.height)));
      gl.uniform1f(u.uMaskLod, Math.max(0, Math.min(maxLod, Math.log2(bevel * 2))));
      gl.uniform1i(u.uUseMask, 1);
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.uniform1i(u.uUseMask, 0);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform2f(u.uBoxMin, centerX - reachX, centerY - reachY);
    gl.uniform2f(u.uBoxSize, reachX * 2, reachY * 2);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return this.canvas;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    gl.deleteTexture(this.backdrop);
    gl.deleteTexture(this.mask);
    gl.deleteVertexArray(this.vao);
    gl.deleteBuffer(this.buffer);
    gl.deleteProgram(this.program);
  }
}

export type GlassBounds = { x: number; y: number; width: number; height: number };
