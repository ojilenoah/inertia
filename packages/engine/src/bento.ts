import type { Item, Seconds } from "./types";
import { easeFn } from "./easing";
import { allKeyTimes } from "./morph";
import { shapeD, type ShapeSpec } from "./shapes";

export type BentoPoint = [number, number];
export interface BentoDivider {
  id: string;
  a: BentoPoint;
  b: BentoPoint;
  /** Editable anchors along this divider, as fractions from a to b. */
  nodes?: number[];
  regionId?: string;
  axis?: "horizontal" | "vertical";
  position?: number;
}
export interface BentoRegion {
  id: string;
  points: BentoPoint[];
  shape: ShapeSpec;
  fill: string;
  hollow: boolean;
  frame?: boolean;
  imageId?: string;
  imageFit?: "cover" | "contain";
}
export interface BentoSpec {
  style: "rounded" | "technical";
  roundness: number;
  dividers: BentoDivider[];
  regions: BentoRegion[];
  lineColor: string;
  lineWidth: number;
  lineOpacity?: number;
}
export interface BentoDrawDirections {
  horizontal: "leftToRight" | "rightToLeft";
  vertical: "topToBottom" | "bottomToTop";
}
export interface BentoRegionLayout extends BentoRegion {
  x: number;
  y: number;
  w: number;
  h: number;
  d: string;
  outlinePoints: BentoPoint[];
  evenodd?: boolean;
  pencilStrokes: { d: string }[];
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const EPS = 1e-6;
const ROOT_REGION: BentoRegion = {
  id: "region-root",
  points: [[0, 0], [1, 0], [1, 1], [0, 1]],
  shape: { type: "rect" },
  fill: "transparent",
  hollow: false,
};

export const BENTO_DEFAULTS: BentoSpec = {
  style: "rounded",
  roundness: 0.12,
  dividers: [],
  regions: [clone(ROOT_REGION)],
  lineColor: "#000000",
  lineWidth: 4,
  lineOpacity: 1,
};

function randomId() { return `cut-${Math.random().toString(36).slice(2, 10)}`; }
const cross = (a: BentoPoint, b: BentoPoint, p: BentoPoint) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
function polygonArea(points: BentoPoint[]) {
  return Math.abs(points.reduce((sum, p, i) => {
    const q = points[(i + 1) % points.length];
    return sum + p[0] * q[1] - q[0] * p[1];
  }, 0)) / 2;
}
function polygonCenter(points: BentoPoint[]): BentoPoint {
  if (!points.length) return [0.5, 0.5];
  return [points.reduce((sum, p) => sum + p[0], 0) / points.length, points.reduce((sum, p) => sum + p[1], 0) / points.length];
}
function contains(points: BentoPoint[], p: BentoPoint) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i], b = points[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
function clipPolygon(points: BentoPoint[], a: BentoPoint, b: BentoPoint, side: 1 | -1): BentoPoint[] {
  const out: BentoPoint[] = [];
  for (let i = 0; i < points.length; i++) {
    const current = points[i], previous = points[(i + points.length - 1) % points.length];
    const dc = cross(a, b, current) * side, dp = cross(a, b, previous) * side;
    const currentInside = dc >= -EPS, previousInside = dp >= -EPS;
    if (currentInside !== previousInside) {
      const ratio = dp / (dp - dc);
      out.push([previous[0] + (current[0] - previous[0]) * ratio, previous[1] + (current[1] - previous[1]) * ratio]);
    }
    if (currentInside) out.push(current);
  }
  return out.filter((p, i) => {
    const prev = out[(i + out.length - 1) % out.length];
    return Math.hypot(p[0] - prev[0], p[1] - prev[1]) > EPS;
  });
}
function regionBounds(region: BentoRegion): [number, number, number, number] {
  const xs = region.points.map((p) => p[0]), ys = region.points.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
function dividerAxis(divider: BentoDivider): "horizontal" | "vertical" {
  return divider.axis ?? (Math.abs(divider.b[0] - divider.a[0]) >= Math.abs(divider.b[1] - divider.a[1]) ? "horizontal" : "vertical");
}
function dividerPoints(region: BentoRegion, divider: BentoDivider): [BentoPoint, BentoPoint] {
  if (!divider.axis || divider.position == null) return [divider.a, divider.b];
  const axis = dividerAxis(divider);
  if (!divider.regionId) {
    return axis === "horizontal"
      ? [[0, divider.position], [1, divider.position]]
      : [[divider.position, 0], [divider.position, 1]];
  }
  const [x0, y0, x1, y1] = regionBounds(region);
  return axis === "horizontal"
    ? [[x0, y0 + divider.position * (y1 - y0)], [x1, y0 + divider.position * (y1 - y0)]]
    : [[x0 + divider.position * (x1 - x0), y0], [x0 + divider.position * (x1 - x0), y1]];
}
function splitRegions(regions: BentoRegion[], divider: BentoDivider): BentoRegion[] {
  const next: BentoRegion[] = [];
  for (const region of regions) {
    if (divider.regionId && region.id !== divider.regionId) { next.push(region); continue; }
    const [a, b] = dividerPoints(region, divider);
    if (divider.regionId) { divider.a = a; divider.b = b; }
    const positive = clipPolygon(region.points, a, b, 1);
    const negative = clipPolygon(region.points, a, b, -1);
    if (polygonArea(positive) > EPS && polygonArea(negative) > EPS) {
      next.push({ ...region, id: `${region.id}/${divider.id}:a`, points: positive });
      next.push({ ...region, id: `${region.id}/${divider.id}:b`, points: negative });
    } else next.push(region);
  }
  return next;
}
function createRegions(spec: BentoSpec, previous: BentoSpec): BentoRegion[] {
  let regions = [clone(ROOT_REGION)];
  for (const divider of spec.dividers) regions = splitRegions(regions, divider);
  return regions.map((region) => {
    const center = polygonCenter(region.points);
    const source = previous.regions.find((old) => contains(old.points, center)) ?? previous.regions[0];
    return {
      ...region,
      shape: clone(source?.shape ?? { type: "rect" }),
      fill: source?.fill ?? "#3A5BFF",
      hollow: source?.hollow ?? false,
      frame: source?.frame ?? false,
      imageId: source?.imageId,
      imageFit: source?.imageFit ?? "cover",
    };
  });
}
function validSpec(spec: BentoSpec | undefined): spec is BentoSpec {
  return !!spec && Array.isArray(spec.dividers) && Array.isArray(spec.regions) && spec.regions.every((r) => Array.isArray(r.points));
}
function isAxisAlignedBoundaryCut(a: BentoPoint, b: BentoPoint) {
  const acrossX = (Math.abs(a[0]) < EPS && Math.abs(b[0] - 1) < EPS) || (Math.abs(b[0]) < EPS && Math.abs(a[0] - 1) < EPS);
  const acrossY = (Math.abs(a[1]) < EPS && Math.abs(b[1] - 1) < EPS) || (Math.abs(b[1]) < EPS && Math.abs(a[1] - 1) < EPS);
  return (acrossX && Math.abs(a[1] - b[1]) < EPS) || (acrossY && Math.abs(a[0] - b[0]) < EPS);
}
function axisAlignedSpec(spec: BentoSpec): BentoSpec {
  const normalizeCuts = spec.dividers.some((divider) => !divider.regionId &&
    (!divider.axis || divider.position == null || !isAxisAlignedBoundaryCut(divider.a, divider.b)));
  const legacyFill = spec.regions.length > 0 && spec.regions.every((region) => typeof region.fill === "string" && region.fill.toLowerCase() === "#3a5bff");
  const legacyLine = typeof spec.lineColor === "string" && spec.lineColor.toLowerCase() === "#20242d";
  if (!normalizeCuts && !legacyFill && !legacyLine) return spec;
  const previous = clone(spec);
  if (legacyFill) previous.regions = previous.regions.map((region) => ({ ...region, fill: "transparent" }));
  if (legacyLine) previous.lineColor = "#000000";
  const next = clone(previous);
  next.dividers = spec.dividers.map((divider) => {
    if (divider.regionId) return divider;
    const horizontal = divider.axis ?? Math.abs(divider.b[0] - divider.a[0]) >= Math.abs(divider.b[1] - divider.a[1]);
    const position = divider.position ?? clamp(horizontal ? (divider.a[1] + divider.b[1]) / 2 : (divider.a[0] + divider.b[0]) / 2, 0.01, 0.99);
    const level = clamp(position, 0.01, 0.99);
    return horizontal
      ? { ...divider, a: [0, level] as BentoPoint, b: [1, level] as BentoPoint, axis: "horizontal", position: level }
      : { ...divider, a: [level, 0] as BentoPoint, b: [level, 1] as BentoPoint, axis: "vertical", position: level };
  });
  next.regions = normalizeCuts ? createRegions(next, previous) : previous.regions;
  return next;
}

function seeded(id: string, edge: number, sample: number, pass: number) {
  let seed = edge * 73856093 + sample * 19349663 + pass * 83492791;
  for (const char of id) seed = (seed * 31 + char.charCodeAt(0)) >>> 0;
  const value = Math.sin(seed * 0.0001) * 43758.5453;
  return value - Math.floor(value);
}
function pencilStrokes(id: string, points: BentoPoint[], offsetX: number, offsetY: number, lineWidth: number, progress = 1, reverse: boolean | boolean[] = false) {
  const strokes: { d: string }[] = [];
  if (lineWidth <= 0 || progress <= 0) return strokes;
  const edgeCount = points.length > 2 ? points.length : Math.max(0, points.length - 1);
  for (let edge = 0; edge < edgeCount; edge++) {
    const point = points[edge];
    const next = points[(edge + 1) % points.length];
    const x0 = point[0] - offsetX, y0 = point[1] - offsetY, x1 = next[0] - offsetX, y1 = next[1] - offsetY;
    const dx = x1 - x0, dy = y1 - y0, length = Math.hypot(dx, dy);
    if (length < 2) continue;
    const ux = dx / length, uy = dy / length, nx = -uy, ny = ux;
    for (let pass = 0; pass < 2; pass++) {
      const startOverrun = 5 + seeded(id, edge, 0, pass) * 17;
      const endOverrun = 5 + seeded(id, edge, 1, pass) * 23;
      const offset = pass === 0 ? 0 : (seeded(id, edge, 2, pass) - 0.5) * Math.min(1.2, lineWidth * 0.2);
      const count = Math.min(80, Math.max(10, Math.ceil((length + startOverrun + endOverrun) / 5)));
      const upper: BentoPoint[] = [], lower: BentoPoint[] = [];
      for (let i = 0; i <= count; i++) {
        const along = -startOverrun + ((length + startOverrun + endOverrun) * i) / count;
        const rough = (seeded(id, edge, i, pass) - 0.5) * (pass === 0 ? 0.55 : 0.9);
        const drift = Math.sin((along / Math.max(length, 1)) * Math.PI * 2 + edge * 0.7 + pass) * 0.3;
        const across = offset + rough + drift;
        const x = x0 + ux * along + nx * across, y = y0 + uy * along + ny * across;
        const fromStart = along + startOverrun, toEnd = length + endOverrun - along;
        const taper = Math.min(1, fromStart / 7, toEnd / 8);
        const width = (pass === 0 ? lineWidth : lineWidth * 0.38) * Math.max(0, taper);
        upper.push([x + nx * width / 2, y + ny * width / 2]);
        lower.push([x - nx * width / 2, y - ny * width / 2]);
      }
      const last = progress < 1 ? Math.max(1, Math.min(count, Math.ceil(count * progress))) : count;
      const backwards = Array.isArray(reverse) ? reverse[edge] ?? false : reverse;
      const first = progress < 1 && backwards ? count - last : 0;
      const end = progress < 1 && backwards ? count : last;
      const visibleUpper = upper.slice(first, end + 1), visibleLower = lower.slice(first, end + 1);
      if (progress < 1) {
        const tipIndex = backwards ? 0 : visibleUpper.length - 1;
        const tip: BentoPoint = [
          (visibleUpper[tipIndex][0] + visibleLower[tipIndex][0]) / 2,
          (visibleUpper[tipIndex][1] + visibleLower[tipIndex][1]) / 2,
        ];
        visibleUpper[tipIndex] = tip;
        visibleLower[tipIndex] = tip;
      }
      const outline = [...visibleUpper, ...visibleLower.reverse()];
      strokes.push({ d: outline.map((p, i) => `${i ? "L" : "M"}${(p[0] - offsetX).toFixed(1)} ${(p[1] - offsetY).toFixed(1)}`).join("") + "Z" });
    }
  }
  return strokes;
}

/** Spread line starts across just 4% of the animation, then let every line draw at once. */
export function bentoLineProgress(progress: number, index: number, count: number) {
  const totalDelay = count > 1 ? 0.04 : 0;
  const delay = totalDelay * clamp(index, 0, count - 1) / Math.max(1, count - 1);
  return clamp((progress - delay) / (1 - totalDelay), 0, 1);
}

function reverseForDirection(a: BentoPoint, b: BentoPoint, directions: BentoDrawDirections) {
  const horizontal = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]);
  return horizontal ? (directions.horizontal === "leftToRight" ? a[0] > b[0] : a[0] < b[0])
    : (directions.vertical === "topToBottom" ? a[1] > b[1] : a[1] < b[1]);
}

const DEFAULT_DRAW_DIRECTIONS: BentoDrawDirections = { horizontal: "leftToRight", vertical: "topToBottom" };

export function bentoPencilStrokes(
  spec: BentoSpec, w: number, h: number, drawProgress?: number, directions: BentoDrawDirections = DEFAULT_DRAW_DIRECTIONS,
): { id: string; d: string }[] {
  if (spec.style !== "technical" || spec.lineWidth <= 0) return [];
  const strokes: { id: string; d: string }[] = [];
  const progressFor = (index: number) => drawProgress == null ? 1 : bentoLineProgress(drawProgress, index, spec.dividers.length + 1);
  const frame: BentoPoint[] = [[0, 0], [w, 0], [w, h], [0, h]];
  const frameReverse = frame.map((point, index) => reverseForDirection(point, frame[(index + 1) % frame.length], directions));
  const add = (id: string, points: BentoPoint[], progress: number, reverse: boolean | boolean[]) => {
    for (const [index, stroke] of pencilStrokes(id, points, 0, 0, spec.lineWidth, progress, reverse).entries()) strokes.push({ id: `${id}-${index}`, ...stroke });
  };
  add("frame", frame, progressFor(0), frameReverse);
  spec.dividers.forEach((divider, index) => {
    const a: BentoPoint = [divider.a[0] * w, divider.a[1] * h], b: BentoPoint = [divider.b[0] * w, divider.b[1] * h];
    add(divider.id, [a, b], progressFor(index + 1), reverseForDirection(a, b, directions));
  });
  return strokes;
}

export function bentoStrokePaths(spec: BentoSpec, w: number, h: number, directions: BentoDrawDirections = DEFAULT_DRAW_DIRECTIONS): BentoPoint[][] {
  const radius = spec.style === "rounded" ? Math.min(w, h) / 2 * clamp(spec.roundness, 0, 1) : 0;
  const frame: BentoPoint[] = [];
  const arc = (cx: number, cy: number, from: number, to: number) => {
    for (let i = 0; i <= 8; i++) {
      const angle = ((from + (to - from) * i / 8) * Math.PI) / 180;
      frame.push([cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius]);
    }
  };
  if (radius) {
    frame.push([radius, 0], [w - radius, 0]);
    arc(w - radius, radius, -90, 0);
    frame.push([w, h - radius]);
    arc(w - radius, h - radius, 0, 90);
    frame.push([radius, h]);
    arc(radius, h - radius, 90, 180);
    frame.push([0, radius]);
    arc(radius, radius, 180, 270);
    frame.push(frame[0]);
  } else frame.push([0, 0], [w, 0], [w, h], [0, h], [0, 0]);
  return [
    frame,
    ...spec.dividers.map((divider) => {
      const a: BentoPoint = [divider.a[0] * w, divider.a[1] * h], b: BentoPoint = [divider.b[0] * w, divider.b[1] * h];
      return reverseForDirection(a, b, directions) ? [b, a] : [a, b];
    }),
  ];
}

export function bentoRegionLayouts(spec: BentoSpec, w: number, h: number, time = 0): BentoRegionLayout[] {
  return spec.regions.map((region) => {
    const sourcePoints = region.points.map(([px, py]) => [px * w, py * h] as BentoPoint);
    const center = polygonCenter(sourcePoints);
    const sourceXs = sourcePoints.map((p) => p[0]), sourceYs = sourcePoints.map((p) => p[1]);
    const halfGapX = Math.min(Math.max(0, spec.lineWidth) / 2, (Math.max(...sourceXs) - Math.min(...sourceXs)) / 3);
    const halfGapY = Math.min(Math.max(0, spec.lineWidth) / 2, (Math.max(...sourceYs) - Math.min(...sourceYs)) / 3);
    const originalPoints = sourcePoints.map(([px, py]) => {
      let x = px, y = py;
      for (const divider of spec.dividers) {
        const [ax, ay] = divider.a, [bx, by] = divider.b;
        if (Math.abs(ax - bx) < EPS && ax > EPS && ax < 1 - EPS && Math.abs(px - ax * w) < EPS * w) {
          x += center[0] < ax * w ? -halfGapX : halfGapX;
        } else if (Math.abs(ay - by) < EPS && ay > EPS && ay < 1 - EPS && Math.abs(py - ay * h) < EPS * h) {
          y += center[1] < ay * h ? -halfGapY : halfGapY;
        }
      }
      return [x, y] as BentoPoint;
    });
    const xs = originalPoints.map((p) => p[0]), ys = originalPoints.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const points = originalPoints;
    const pxs = points.map((p) => p[0]), pys = points.map((p) => p[1]);
    const x = Math.min(...pxs), y = Math.min(...pys), rw = Math.max(0, Math.max(...pxs) - x), rh = Math.max(0, Math.max(...pys) - y);
    const poly = points.map((p, i) => `${i ? "L" : "M"}${(p[0] - x).toFixed(2)} ${(p[1] - y).toFixed(2)}`).join("") + "Z";
    const rounded = spec.style === "rounded" && region.shape.type === "rect" && region.points.length === 4 &&
      region.points.every((p) => Math.abs(p[0] - x0 / w) < EPS || Math.abs(p[0] - x1 / w) < EPS) &&
      region.points.every((p) => Math.abs(p[1] - y0 / h) < EPS || Math.abs(p[1] - y1 / h) < EPS);
    const outline = region.shape.type === "rect" && !rounded
      ? { d: poly }
      : shapeD(rounded ? { ...region.shape, round: spec.roundness } : region.shape, rw, rh, time);
    return {
      ...region, x, y, w: rw, h: rh, d: outline.d, outlinePoints: points.map(([px, py]) => [px / w, py / h] as BentoPoint), evenodd: outline.evenodd,
      pencilStrokes: spec.style === "technical" && region.hollow ? pencilStrokes(region.id, points, x, y, spec.lineWidth) : [],
    };
  });
}

export function addBentoDivider(spec: BentoSpec, a: BentoPoint, b: BentoPoint, targetId?: string): BentoSpec {
  const parent = targetId ? spec.regions.find((region) => region.id === targetId) : ROOT_REGION;
  if (!parent) return spec;
  const [x0, y0, x1, y1] = regionBounds(parent);
  const horizontal = Math.abs(a[1] - b[1]) < EPS &&
    ((Math.abs(a[0] - x0) < EPS && Math.abs(b[0] - x1) < EPS) || (Math.abs(b[0] - x0) < EPS && Math.abs(a[0] - x1) < EPS)) &&
    a[1] > y0 + EPS && a[1] < y1 - EPS;
  const vertical = Math.abs(a[0] - b[0]) < EPS &&
    ((Math.abs(a[1] - y0) < EPS && Math.abs(b[1] - y1) < EPS) || (Math.abs(b[1] - y0) < EPS && Math.abs(a[1] - y1) < EPS)) &&
    a[0] > x0 + EPS && a[0] < x1 - EPS;
  if ((!horizontal && !vertical) || Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.005) return spec;
  const axis = horizontal ? "horizontal" : "vertical";
  const position = horizontal ? (a[1] - y0) / (y1 - y0) : (a[0] - x0) / (x1 - x0);
  const next = clone(spec);
  next.dividers.push({ id: randomId(), a, b, ...(targetId ? { regionId: targetId } : {}), axis, position });
  next.regions = createRegions(next, spec);
  return next.regions.length > spec.regions.length ? next : spec;
}

function regionsBeforeDivider(spec: BentoSpec, dividerId: string) {
  let regions = [clone(ROOT_REGION)];
  for (const divider of spec.dividers) {
    if (divider.id === dividerId) return regions;
    regions = splitRegions(regions, clone(divider));
  }
  return regions;
}

export function moveBentoDivider(spec: BentoSpec, dividerId: string, level: number): BentoSpec {
  const next = clone(spec);
  const target = next.dividers.find((d) => d.id === dividerId);
  if (!target) return spec;
  const parent = target.regionId
    ? regionsBeforeDivider(next, dividerId).find((region) => region.id === target.regionId)
    : ROOT_REGION;
  if (!parent) return spec;
  const [x0, y0, x1, y1] = regionBounds(parent);
  const horizontal = dividerAxis(target) === "horizontal";
  const span = horizontal ? y1 - y0 : x1 - x0;
  const position = target.regionId ? (level - (horizontal ? y0 : x0)) / (span || 1) : level;
  target.axis = horizontal ? "horizontal" : "vertical";
  target.position = clamp(position, 0.01, 0.99);
  if (!target.regionId) {
    const global = target.position;
    target.a = horizontal ? [0, global] : [global, 0];
    target.b = horizontal ? [1, global] : [global, 1];
  }
  next.regions = createRegions(next, spec);
  return next.regions.length < spec.regions.length ? spec : next;
}

export function removeBentoDivider(spec: BentoSpec, dividerId: string): BentoSpec {
  const next = clone(spec);
  const divider = next.dividers.find((d) => d.id === dividerId);
  if (!divider) return spec;
  const prefix = `${divider.regionId ?? "region-root"}/${divider.id}:`;
  const globalChildPath = `/${divider.id}:`;
  next.dividers = next.dividers.filter((d) => d.id !== dividerId &&
    !(divider.regionId ? d.regionId?.startsWith(prefix) : d.regionId?.includes(globalChildPath)));
  next.regions = createRegions(next, spec);
  return next;
}

function blendBento(a: BentoSpec, b: BentoSpec, p: number): BentoSpec {
  const e = easeFn("ease")(p);
  const fromIds = new Set(a.dividers.map((divider) => divider.id));
  const lerpPoint = (from: BentoPoint, to: BentoPoint): BentoPoint => [
    from[0] + (to[0] - from[0]) * e,
    from[1] + (to[1] - from[1]) * e,
  ];
  const dividers = a.dividers.map((from) => {
    const d = b.dividers.find((divider) => divider.id === from.id);
    if (!d) {
      const center: BentoPoint = [(from.a[0] + from.b[0]) / 2, (from.a[1] + from.b[1]) / 2];
      return { ...from, a: lerpPoint(from.a, center), b: lerpPoint(from.b, center), axis: undefined, position: undefined };
    }
    const axis = dividerAxis(d);
    const fromPosition = from.position ?? (axis === "horizontal" ? from.a[1] : from.a[0]);
    const toPosition = d.position ?? (axis === "horizontal" ? d.a[1] : d.a[0]);
    return { ...d, axis, position: fromPosition + (toPosition - fromPosition) * e };
  });
  for (const d of b.dividers) {
    if (fromIds.has(d.id)) continue;
    const center: BentoPoint = [(d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2];
    dividers.push({ ...d, a: lerpPoint(center, d.a), b: lerpPoint(center, d.b), axis: undefined, position: undefined });
  }
  const mixed = {
    ...b,
    roundness: a.roundness + (b.roundness - a.roundness) * e,
    lineWidth: a.lineWidth + (b.lineWidth - a.lineWidth) * e,
    lineOpacity: (a.lineOpacity ?? 1) + ((b.lineOpacity ?? 1) - (a.lineOpacity ?? 1)) * e,
    dividers,
  };
  const regions = createRegions(mixed, b);
  for (const region of regions) {
    const center = polygonCenter(region.points);
    const source = a.regions.find((candidate) => contains(candidate.points, center)) ?? a.regions[0];
    region.frame = source?.frame ?? false;
    region.imageId = source?.imageId;
    region.imageFit = source?.imageFit ?? "cover";
  }
  return { ...mixed, regions };
}

export function bentoAt(item: Pick<Item, "bento" | "bentoKeys">, local: Seconds): BentoSpec {
  const keys = item.bentoKeys;
  const normalize = (spec: BentoSpec | undefined) => axisAlignedSpec(validSpec(spec) ? spec : BENTO_DEFAULTS);
  if (!keys?.length) return normalize(item.bento);
  if (local <= keys[0].t) return normalize(keys[0].spec);
  const last = keys[keys.length - 1];
  if (local >= last.t) return normalize(last.spec);
  let i = 0;
  while (i < keys.length - 2 && local >= keys[i + 1].t) i++;
  const a = keys[i], b = keys[i + 1];
  const from = normalize(a.spec), to = normalize(b.spec);
  return blendBento(from, to, (local - a.t) / (b.t - a.t || 1e-9));
}

export function setBento(item: Item, t: Seconds, spec: BentoSpec) {
  const times = allKeyTimes(item);
  const local = clamp(t - item.start, 0, item.end - item.start);
  if (!times.length) { item.bento = spec; return; }
  if (!item.bentoKeys?.length) {
    item.bentoKeys = times.filter((x) => Math.abs(x - local) > 1e-4).map((x) => ({ t: x, spec: clone(item.bento ?? BENTO_DEFAULTS) }));
  }
  const hit = item.bentoKeys.find((q) => Math.abs(q.t - local) < 1e-4);
  if (hit) hit.spec = spec;
  else { item.bentoKeys.push({ t: local, spec }); item.bentoKeys.sort((a, b) => a.t - b.t); }
}
