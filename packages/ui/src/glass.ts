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
  frost: number;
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
uniform float uAngle, uRadius, uRefraction, uBevel, uFrost, uAberration, uTintAmount, uMagnify, uRimLight, uHighlight, uEdge, uOpacity;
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
vec2 maskUV(vec2 p) {
  return vec2(p.x, uRes.y - p.y) / uRes;
}
vec4 sampleBackdrop(vec2 p) {
  vec2 uv = maskUV(p);
  if (uFrost < 0.01) return textureLod(uBackdrop, uv, 0.0);
  vec2 px = vec2(exp2(uFrost) * 0.5) / uRes;
  vec4 soft = textureLod(uBackdrop, uv, uFrost) * 2.0;
  soft += textureLod(uBackdrop, uv + vec2(px.x, px.y), uFrost);
  soft += textureLod(uBackdrop, uv + vec2(-px.x, px.y), uFrost);
  soft += textureLod(uBackdrop, uv + vec2(px.x, -px.y), uFrost);
  soft += textureLod(uBackdrop, uv + vec2(-px.x, -px.y), uFrost);
  return soft / 6.0;
}
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 uv = vec2(p.x, uRes.y - p.y) / uRes;
  vec2 rel = p - uCenter;
  vec2 q = toLocal(rel);
  float d = sdShape(q);
  float coverage = uUseMask == 1 ? texture(uMask, uv).a : 1.0;
  if ((uUseMask == 0 && d > 1.5) || coverage < 0.01) discard;

  vec2 e = vec2(1.0, 0.0);
  vec2 gr = vec2(sdShape(q + e.xy) - sdShape(q - e.xy), sdShape(q + e.yx) - sdShape(q - e.yx));
  vec2 g = toWorld(gr / (length(gr) + 1e-6));
  if (uUseMask == 1) {
    vec2 directions[8] = vec2[8](
      vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0),
      vec2(0.7071, 0.7071), vec2(-0.7071, 0.7071), vec2(0.7071, -0.7071), vec2(-0.7071, -0.7071)
    );
    float stepSize = max(1.0, uBevel / 8.0);
    float nearest = uBevel;
    vec2 nearestDir = vec2(0.0);
    for (int direction = 0; direction < 8; direction++) {
      for (int step = 1; step <= 8; step++) {
        float distance = stepSize * float(step);
        float alpha = texture(uMask, maskUV(p + directions[direction] * distance)).a;
        if (alpha < 0.5 && distance < nearest) {
          nearest = max(0.0, distance - stepSize * 0.5);
          nearestDir = directions[direction];
          break;
        }
      }
    }
    d = -nearest;
    if (length(nearestDir) > 0.0) g = nearestDir;
  }
  float t = clamp(-d / uBevel, 0.0, 1.0);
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
  col += vec3(1.0 - smoothstep(0.0, 2.0, abs(d + 1.0))) * uEdge;
  float alpha = (1.0 - smoothstep(-0.75, 0.75, d)) * uOpacity * coverage;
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
  const match = /^#([0-9a-f]{6})$/i.exec(value);
  if (!match) return [1, 1, 1];
  return [0, 2, 4].map((offset) => parseInt(match[1].slice(offset, offset + 2), 16) / 255) as [number, number, number];
}

export class GlassCompositor {
  private readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly buffer: WebGLBuffer;
  private readonly backdrop: WebGLTexture;
  private readonly mask: WebGLTexture;
  private backdropSize = "";
  private maskSize = "";
  private sourceReady = false;
  private disposed = false;
  private lastBounds: GlassBounds | null = null;
  bounds: GlassBounds | null = null;

  constructor(readonly canvas: HTMLCanvasElement = document.createElement("canvas")) {
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, preserveDrawingBuffer: true });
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
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.bindTexture(gl.TEXTURE_2D, mask);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  render(source: HTMLCanvasElement, shape: GlassShape, updateBackdrop = true): HTMLCanvasElement {
    if (this.disposed) throw new Error("The Liquid Glass compositor has been disposed.");
    const gl = this.gl;
    const { width, height } = source;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.lastBounds = null;
    }
    gl.viewport(0, 0, width, height);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.DEPTH_TEST);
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
      gl.generateMipmap(gl.TEXTURE_2D);
      this.sourceReady = true;
    }
    gl.uniform1i(gl.getUniformLocation(this.program, "uBackdrop"), 0);
    gl.uniform2f(gl.getUniformLocation(this.program, "uRes"), width, height);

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
    gl.clearColor(0, 0, 0, 0);
    gl.enable(gl.SCISSOR_TEST);
    const clearBounds = (area: GlassBounds | null) => {
      if (!area) return;
      gl.scissor(area.x, height - area.y - area.height, area.width, area.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
    };
    clearBounds(this.lastBounds);
    clearBounds(bounds);
    this.lastBounds = bounds;
    this.bounds = bounds;
    if (!bounds) {
      gl.disable(gl.SCISSOR_TEST);
      gl.bindVertexArray(null);
      gl.bindTexture(gl.TEXTURE_2D, null);
      return this.canvas;
    }

    gl.uniform2f(gl.getUniformLocation(this.program, "uCenter"), shape.x * scaleX, shape.y * scaleY);
    gl.uniform2f(gl.getUniformLocation(this.program, "uHalf"), hx, hy);
    gl.uniform2f(gl.getUniformLocation(this.program, "uLight"), -0.6, -0.8);
    gl.uniform1f(gl.getUniformLocation(this.program, "uAngle"), shape.rotation);
    gl.uniform1f(gl.getUniformLocation(this.program, "uRadius"), Math.max(0, Math.min(shape.radius * Math.min(scaleX, scaleY), hx, hy)));
    gl.uniform1i(gl.getUniformLocation(this.program, "uShape"), shape.ellipse ? 1 : 0);
    gl.uniform1f(gl.getUniformLocation(this.program, "uRefraction"), refraction);
    gl.uniform1f(gl.getUniformLocation(this.program, "uBevel"), bevel);
    gl.uniform1f(gl.getUniformLocation(this.program, "uFrost"), shape.frost);
    gl.uniform1f(gl.getUniformLocation(this.program, "uAberration"), shape.aberration);
    gl.uniform1f(gl.getUniformLocation(this.program, "uTintAmount"), shape.tintAmount);
    gl.uniform1f(gl.getUniformLocation(this.program, "uMagnify"), Math.max(1, shape.magnify));
    gl.uniform1f(gl.getUniformLocation(this.program, "uRimLight"), shape.rimLight);
    gl.uniform1f(gl.getUniformLocation(this.program, "uHighlight"), shape.highlight);
    gl.uniform1f(gl.getUniformLocation(this.program, "uEdge"), shape.edge);
    gl.uniform1f(gl.getUniformLocation(this.program, "uOpacity"), shape.amount);
    gl.uniform3fv(gl.getUniformLocation(this.program, "uTint"), tintRgb(shape.tint));
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.mask);
    gl.uniform1i(gl.getUniformLocation(this.program, "uMask"), 1);
    if (shape.mask) {
      const maskSize = `${shape.mask.width}x${shape.mask.height}`;
      if (this.maskSize !== maskSize) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, shape.mask);
        this.maskSize = maskSize;
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, shape.mask);
      }
      gl.uniform1i(gl.getUniformLocation(this.program, "uUseMask"), 1);
    } else {
      gl.uniform1i(gl.getUniformLocation(this.program, "uUseMask"), 0);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform2f(gl.getUniformLocation(this.program, "uBoxMin"), centerX - reachX, centerY - reachY);
    gl.uniform2f(gl.getUniformLocation(this.program, "uBoxSize"), reachX * 2, reachY * 2);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disable(gl.SCISSOR_TEST);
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
