export type RulerOrientation = "horizontal" | "vertical" | "circular";

export interface RulerSpec {
  orientation: RulerOrientation;
  min: number;
  max: number;
  majorStep: number;
  minorTicks: number;
  snap: boolean;
  color: string;
  highlightColor: string;
}

export const RULER_DEFAULTS: RulerSpec = {
  orientation: "horizontal",
  min: 0,
  max: 100,
  majorStep: 10,
  minorTicks: 5,
  snap: true,
  color: "#C9B46B",
  highlightColor: "#F5D774",
};

export interface RulerTick {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  major: boolean;
  active: boolean;
}

export interface RulerLabel {
  x: number;
  y: number;
  text: string;
  anchor: "start" | "middle" | "end";
  active: boolean;
}

export interface RulerLayout {
  color: string;
  highlightColor: string;
  fontSize: number;
  axis?: [number, number, number, number];
  circle?: { cx: number; cy: number; radius: number };
  ticks: RulerTick[];
  labels: RulerLabel[];
  marker: { x1: number; y1: number; x2: number; y2: number; radius: number };
}

function colorOr(value: string | undefined, fallback: string): string {
  return value && /^#[\da-f]{3,8}$/i.test(value) ? value : fallback;
}

function formatTick(value: number): string {
  return (Math.abs(value) < 1e-8 ? 0 : Number(value.toFixed(2))).toString();
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) < 1e-6;
}

/** Shared ruler geometry for the live editor and rendered output. */
export function rulerLayout(spec: Partial<RulerSpec> | undefined, width: number, height: number, value: number): RulerLayout {
  const orientation: RulerOrientation = spec?.orientation === "vertical" || spec?.orientation === "circular"
    ? spec.orientation
    : "horizontal";
  const min = Number.isFinite(spec?.min) ? spec!.min! : RULER_DEFAULTS.min;
  const requestedMax = Number.isFinite(spec?.max) ? spec!.max! : RULER_DEFAULTS.max;
  const max = requestedMax > min ? requestedMax : min + 1;
  const range = max - min;
  const majorStep = Math.min(range, Math.max(Number.isFinite(spec?.majorStep) && spec!.majorStep! > 0 ? spec!.majorStep! : RULER_DEFAULTS.majorStep, range / 40));
  const minorTicks = Math.max(1, Math.min(10, Math.round(Number.isFinite(spec?.minorTicks) ? spec!.minorTicks! : RULER_DEFAULTS.minorTicks)));
  const color = colorOr(spec?.color, RULER_DEFAULTS.color);
  const highlightColor = colorOr(spec?.highlightColor, RULER_DEFAULTS.highlightColor);
  const snap = spec?.snap ?? RULER_DEFAULTS.snap;
  const w = Math.max(1, width), h = Math.max(1, height);
  const rawValue = Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
  const candidate = snap ? min + Math.round((rawValue - min) / majorStep) * majorStep : rawValue;
  const displayValue = orientation === "circular"
    ? min + (((candidate - min) % range) + range) % range
    : Math.min(max, Math.max(min, candidate));
  const closestCandidate = min + Math.round((displayValue - min) / majorStep) * majorStep;
  const closestMajor = orientation === "circular"
    ? min + (((closestCandidate - min) % range) + range) % range
    : Math.min(max, Math.max(min, closestCandidate));
  const fontSize = Math.max(10, Math.min(18, Math.min(w, h) * 0.12));
  const ticks: RulerTick[] = [];
  const labels: RulerLabel[] = [];
  const addTick = (tickValue: number, x1: number, y1: number, x2: number, y2: number, major: boolean) => {
    const active = major && near(tickValue, closestMajor);
    ticks.push({ x1, y1, x2, y2, major, active });
    return active;
  };
  const tickValues: number[] = [];
  const minorStep = majorStep / minorTicks;
  const count = Math.floor(range / minorStep + 1e-7);
  for (let i = 0; i <= count; i++) tickValues.push(min + i * minorStep);
  if (orientation !== "circular" && (tickValues.length === 0 || !near(tickValues[tickValues.length - 1], max))) tickValues.push(max);

  if (orientation === "horizontal") {
    const margin = Math.min(28, w * 0.08);
    const x0 = margin, x1 = Math.max(margin, w - margin), axisY = h * 0.68;
    const position = (v: number) => x0 + ((v - min) / range) * (x1 - x0);
    const axis: [number, number, number, number] = [x0, axisY, x1, axisY];
    for (const tickValue of tickValues) {
      const major = near((tickValue - min) / majorStep, Math.round((tickValue - min) / majorStep)) || near(tickValue, max);
      const x = position(tickValue), active = addTick(tickValue, x, axisY - (major ? 20 : 10), x, axisY, major);
      if (major) labels.push({ x, y: axisY - 30, text: formatTick(tickValue), anchor: "middle", active });
    }
    const x = position(displayValue);
    return { color, highlightColor, fontSize, axis, ticks, labels, marker: { x1: x, y1: axisY - 38, x2: x, y2: axisY + 13, radius: 4 } };
  }

  if (orientation === "vertical") {
    const margin = Math.min(28, h * 0.08);
    const y0 = margin, y1 = Math.max(margin, h - margin), axisX = w * 0.32;
    const position = (v: number) => y0 + ((v - min) / range) * (y1 - y0);
    const axis: [number, number, number, number] = [axisX, y0, axisX, y1];
    for (const tickValue of tickValues) {
      const major = near((tickValue - min) / majorStep, Math.round((tickValue - min) / majorStep)) || near(tickValue, max);
      const y = position(tickValue), active = addTick(tickValue, axisX, y, axisX + (major ? 20 : 10), y, major);
      if (major) labels.push({ x: axisX + 30, y, text: formatTick(tickValue), anchor: "start", active });
    }
    const y = position(displayValue);
    return { color, highlightColor, fontSize, axis, ticks, labels, marker: { x1: axisX - 12, y1: y, x2: axisX + 27, y2: y, radius: 4 } };
  }

  const cx = w / 2, cy = h / 2, radius = Math.max(1, Math.min(w, h) * 0.3);
  const circle = { cx, cy, radius };
  for (const tickValue of tickValues) {
    if (tickValue >= max - 1e-7) continue;
    const major = near((tickValue - min) / majorStep, Math.round((tickValue - min) / majorStep));
    const angle = -Math.PI / 2 + ((tickValue - min) / range) * Math.PI * 2;
    const innerRadius = radius - (major ? 16 : 8);
    const x1 = cx + Math.cos(angle) * innerRadius, y1 = cy + Math.sin(angle) * innerRadius;
    const x2 = cx + Math.cos(angle) * radius, y2 = cy + Math.sin(angle) * radius;
    const active = addTick(tickValue, x1, y1, x2, y2, major);
    if (major) {
      const labelRadius = radius + 24;
      const lx = cx + Math.cos(angle) * labelRadius, ly = cy + Math.sin(angle) * labelRadius;
      const anchor = Math.cos(angle) > 0.25 ? "start" : Math.cos(angle) < -0.25 ? "end" : "middle";
      labels.push({ x: lx, y: ly, text: formatTick(tickValue), anchor, active });
    }
  }
  const fraction = ((displayValue - min) / range) % 1;
  const markerAngle = -Math.PI / 2 + fraction * Math.PI * 2;
  const innerMarkerRadius = radius * 0.62, outerMarkerRadius = radius + 8;
  return {
    color, highlightColor, fontSize, circle, ticks, labels,
    marker: {
      x1: cx + Math.cos(markerAngle) * innerMarkerRadius,
      y1: cy + Math.sin(markerAngle) * innerMarkerRadius,
      x2: cx + Math.cos(markerAngle) * outerMarkerRadius,
      y2: cy + Math.sin(markerAngle) * outerMarkerRadius,
      radius: 4,
    },
  };
}
