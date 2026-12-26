import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { BentoDrawDirections, BentoSpec, Item, Project, ShapeSpec } from "@moshion/engine";
import { BENTO_DEFAULTS, PARTICLE_DEFAULTS, addBentoDivider, bentoAt, bentoLineProgress, bentoPencilStrokes, bentoRegionLayouts, bentoStrokePaths, chartProgress, chartSVG, moveBentoDivider, particlesAt, placeItem, removeBentoDivider, setBento, shapeD, subLine, uid } from "@moshion/engine";
import type { BentoPoint } from "@moshion/engine";
import type { Particle, ParticleSpec } from "@moshion/engine";
import { useStore } from "./store";

/*
 * Charts, particles and SVG shapes: adding them, and drawing them in the editor.
 * (The export draws them with the same engine functions.)
 */

function addItem(make: (p: Project, trackId: string, start: number, end: number) => Item) {
  const { project, t, edit, select } = useStore.getState();
  const start = Math.max(0, Math.min(t, project.duration)), end = start + 3;
  let id = "";
  edit((p) => {
    const { trackId } = placeItem(p, "video", start, end, useStore.getState().project.items.find((q) => q.id === useStore.getState().selected)?.trackId, () => uid("V"));
    const it = make(p, trackId, start, end); id = it.id; p.items.push(it);
  });
  select(id);
}
const base = (p: Project) => ({ x: p.width / 2, y: p.height / 2, z: 0, rx: 0, ry: 0, rz: 0, scale: 1, opacity: 1 });

export function addChart() {
  addItem((p, trackId, start, end) => ({
    id: uid("item"), name: "Chart", kind: "chart", trackId, start, end, w: Math.round(p.width * 0.7), h: Math.round(Math.min(p.height * 0.4, p.width * 0.5)), fill: "transparent", tint: "--green", keys: {}, base: base(p),
    chart: { type: "bar", labels: ["Mon", "Tue", "Wed", "Thu", "Fri"], values: [12, 19, 8, 24, 16], grow: true, labelColor: "#555555" },
  } as Item));
  useStore.getState().toast("Chart added · edit its numbers in the Chart card");
}
export function addBento() {
  addItem((p, trackId, start, end) => ({
    id: uid("item"), name: "Bento grid", kind: "bento", trackId, start, end,
    w: Math.round(p.width * 0.62), h: Math.round(p.height * 0.58), fill: "transparent", tint: "--blue", keys: {}, base: base(p),
    bento: JSON.parse(JSON.stringify(BENTO_DEFAULTS)),
  } as Item));
  const { selected, setUI } = useStore.getState();
  if (selected) setUI({ panel: { section: "bento", itemId: selected, x: innerWidth / 2, y: innerHeight / 2 } });
  useStore.getState().toast("Bento grid added");
}
export function addParticles(kind: ParticleSpec["kind"]) {
  addItem((p, trackId, start, end) => ({
    id: uid("item"), name: kind[0].toUpperCase() + kind.slice(1), kind: "particles", trackId, start, end, w: p.width, h: p.height, fill: "transparent", tint: "--orange", keys: {}, base: base(p),
    particles: { ...PARTICLE_DEFAULTS[kind], colors: [...PARTICLE_DEFAULTS[kind].colors] },
  } as Item));
  useStore.getState().toast(`${kind[0].toUpperCase() + kind.slice(1)} added`);
}

/* ---------------- drawing ---------------- */
export function drawParticles(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, parts: Particle[]) {
  for (const q of parts) {
    ctx.globalAlpha = q.alpha; ctx.fillStyle = q.color; ctx.strokeStyle = q.color;
    if (q.shape === "dot") { ctx.beginPath(); ctx.arc(q.x, q.y, q.r, 0, Math.PI * 2); ctx.fill(); continue; }
    ctx.save(); ctx.translate(q.x, q.y); ctx.rotate((q.rot * Math.PI) / 180);
    if (q.shape === "rect") ctx.fillRect(-q.r / 2, -q.r * 0.3, q.r, q.r * 0.6);
    else { ctx.lineWidth = Math.max(1, q.r * 0.5); ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo(-q.len / 2, 0); ctx.lineTo(q.len / 2, 0); ctx.stroke(); }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

export function ChartView({ item, local }: { item: Item; local: number }) {
  if (!item.chart) return null;
  return <div style={{ position: "absolute", inset: 0 }} dangerouslySetInnerHTML={{ __html: chartSVG(item.chart, item.w, item.h, chartProgress(item, local)) }} />;
}
export function BentoView({ item, local, draw, directions }: { item: Item; local: number; draw?: number; directions: BentoDrawDirections }) {
  const spec = bentoAt(item, local);
  const regions = bentoRegionLayouts(spec, item.w, item.h, local);
  const isDrawing = draw != null && draw < 1;
  const drawingStrokes = isDrawing && spec.style !== "technical"
    ? bentoStrokePaths(spec, item.w, item.h, directions).map((points, i) => {
      const progress = bentoLineProgress(draw, i, spec.dividers.length + 1);
      const visible = subLine(points, 0, progress);
      return visible.map(([x, y], index) => `${index ? "L" : "M"}${x} ${y}`).join("");
    })
    : null;
  const selected = useStore((s) => s.selected === item.id);
  const assets = useStore((s) => s.project.assets);
  const sliceMode = useStore((s) => s.ui.bentoSlice === item.id);
  const mode3d = useStore((s) => s.ui.mode3d);
  const pinning = useStore((s) => s.ui.pinning === item.id);
  const imageUrls = useMemo(() => new Map([
    ...(assets ?? []).filter((asset) => asset.kind === "image" && asset.url).map((asset) => [asset.id, asset.url!] as const),
    ...(item.bentoImages ?? []).map((image) => [image.id, image.url] as const),
  ]), [assets, item.bentoImages]);
  const editing = selected && sliceMode && !mode3d && !pinning;
  const [drawing, setDrawing] = useState<{ a: BentoPoint; b: BentoPoint; alt: boolean } | null>(null);
  const [hoveredDividerIds, setHoveredDividerIds] = useState<string[]>([]);
  const [selectedDividerIds, setSelectedDividerIds] = useState<string[]>([]);
  const [movingDividerIds, setMovingDividerIds] = useState<string[]>([]);
  const overlayRef = useRef<SVGSVGElement>(null);
  const mouseRef = useRef<BentoPoint | null>(null);
  const clipId = `bento-frame-${item.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  const clipCells = spec.style === "rounded";
  const frameD = shapeD({ type: "rect", round: spec.style === "rounded" ? spec.roundness : 0 }, item.w, item.h, local).d;
  const lineOpacity = Math.max(0, Math.min(1, spec.lineOpacity ?? 1));
  const toScreen = (svg: SVGSVGElement, [x, y]: BentoPoint): BentoPoint => {
    const matrix = svg.getScreenCTM();
    if (matrix) {
      const mapped = new DOMPoint(x * item.w, y * item.h).matrixTransform(matrix);
      if (Math.abs(mapped.w) > 1e-8 && Number.isFinite(mapped.x) && Number.isFinite(mapped.y)) return [mapped.x / mapped.w, mapped.y / mapped.w];
    }
    const rect = svg.getBoundingClientRect();
    return [rect.left + x * rect.width, rect.top + y * rect.height];
  };
  const svgPoint = (svg: SVGSVGElement, clientX: number, clientY: number): BentoPoint => {
    const matrix = svg.getScreenCTM();
    if (!matrix) return [0.5, 0.5];
    const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
    if (Math.abs(point.w) < 1e-8 || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return [0.5, 0.5];
    return [Math.max(0, Math.min(1, point.x / point.w / item.w)), Math.max(0, Math.min(1, point.y / point.w / item.h))];
  };
  const bounds = (region: BentoSpec["regions"][number]): [number, number, number, number] => {
    const xs = region.points.map((point) => point[0]), ys = region.points.map((point) => point[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  const isHorizontal = (divider: BentoSpec["dividers"][number]) => Math.abs(divider.a[1] - divider.b[1]) <= Math.abs(divider.a[0] - divider.b[0]);
  const dividerParentBounds = (source: BentoSpec, divider: BentoSpec["dividers"][number]): [number, number, number, number] => {
    if (!divider.regionId) return [0, 0, 1, 1];
    const prefix = `${divider.regionId}/${divider.id}:`;
    const children = source.regions.filter((region) => region.id.startsWith(prefix));
    if (!children.length) {
      const parent = source.regions.find((region) => region.id === divider.regionId);
      return parent ? bounds(parent) : [0, 0, 1, 1];
    }
    const boxes = children.map(bounds);
    return [Math.min(...boxes.map((box) => box[0])), Math.min(...boxes.map((box) => box[1])), Math.max(...boxes.map((box) => box[2])), Math.max(...boxes.map((box) => box[3]))];
  };
  const dividerLevel = (source: BentoSpec, divider: BentoSpec["dividers"][number]) => {
    const box = dividerParentBounds(source, divider), horizontal = isHorizontal(divider);
    const low = horizontal ? box[1] : box[0], high = horizontal ? box[3] : box[2];
    return divider.regionId && divider.position != null
      ? low + divider.position * (high - low)
      : horizontal ? divider.position ?? divider.a[1] : divider.position ?? divider.a[0];
  };
  const regionAt = (point: BentoPoint, source: BentoSpec) => source.regions.find((region) => {
    let inside = false;
    for (let i = 0, j = region.points.length - 1; i < region.points.length; j = i++) {
      const a = region.points[i], b = region.points[j];
      if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  }) ?? null;
  const screenDistance = (svg: SVGSVGElement, horizontal: boolean, a: number, b: number, cross: number) => {
    const point = (level: number): BentoPoint => horizontal ? [cross, level] : [level, cross];
    const p = toScreen(svg, point(a)), q = toScreen(svg, point(b));
    return Math.hypot(p[0] - q[0], p[1] - q[1]);
  };
  const snapLevel = (value: number, horizontal: boolean, source: BentoSpec, box: [number, number, number, number], svg: SVGSVGElement, alt: boolean, excludeId?: string) => {
    if (alt) return value;
    const [x0, y0, x1, y1] = box, low = horizontal ? y0 : x0, high = horizontal ? y1 : x1;
    const candidates = [0.25, 1 / 3, 0.5, 2 / 3, 0.75].map((ratio) => low + (high - low) * ratio);
    for (const divider of source.dividers) {
      if (divider.id === excludeId || isHorizontal(divider) !== horizontal) continue;
      const otherBox = dividerParentBounds(source, divider), level = dividerLevel(source, divider);
      const cross = horizontal ? (x0 + x1) / 2 : (y0 + y1) / 2;
      const otherMin = horizontal ? otherBox[0] : otherBox[1], otherMax = horizontal ? otherBox[2] : otherBox[3];
      if (cross >= otherMin - 0.001 && cross <= otherMax + 0.001 && level > low && level < high) candidates.push(level);
    }
    const cross = horizontal ? (x0 + x1) / 2 : (y0 + y1) / 2;
    let nearest = value, distance = Infinity;
    for (const candidate of candidates) {
      const currentDistance = screenDistance(svg, horizontal, candidate, value, cross);
      if (currentDistance < distance) { nearest = candidate; distance = currentDistance; }
    }
    return distance <= 12 ? nearest : value;
  };
  const snapSharedLevel = (value: number, horizontal: boolean, source: BentoSpec, low: number, high: number, alt: boolean, excludeIds: Set<string>) => {
    if (alt || high <= low) return value;
    const candidates = [0.25, 1 / 3, 0.5, 2 / 3, 0.75].map((ratio) => low + (high - low) * ratio);
    for (const divider of source.dividers) {
      const parentKey = `${divider.regionId ?? "region-root"}:${horizontal ? "horizontal" : "vertical"}`;
      if (excludeIds.has(parentKey) || isHorizontal(divider) !== horizontal) continue;
      candidates.push(dividerLevel(source, divider));
    }
    const dimension = horizontal ? item.h : item.w;
    let nearest = value, distance = 12;
    for (const candidate of candidates) {
      if (candidate < low || candidate > high) continue;
      const currentDistance = Math.abs(candidate - value) * dimension;
      if (currentDistance < distance) { nearest = candidate; distance = currentDistance; }
    }
    return nearest;
  };
  const constrainSharedLevel = (value: number, horizontal: boolean, low: number, high: number) => {
    const dimension = horizontal ? item.h : item.w;
    if (!dimension) return (low + high) / 2;
    if ((value - low) * dimension < 40) return low;
    if ((high - value) * dimension < 40) return high;
    const margin = 40 / dimension;
    return Math.max(low + margin, Math.min(high - margin, value));
  };
  const dividerHit = (svg: SVGSVGElement, clientX: number, clientY: number, radius = 14) => {
    const point = svgPoint(svg, clientX, clientY);
    const candidates = spec.dividers.flatMap((divider) => {
      const horizontal = isHorizontal(divider);
      const off = horizontal
        ? Math.abs(point[1] * item.h - dividerLevel(spec, divider) * item.h)
        : Math.abs(point[0] * item.w - dividerLevel(spec, divider) * item.w);
      const along = horizontal ? point[0] * item.w : point[1] * item.h;
      const from = horizontal ? Math.min(divider.a[0], divider.b[0]) * item.w : Math.min(divider.a[1], divider.b[1]) * item.h;
      const to = horizontal ? Math.max(divider.a[0], divider.b[0]) * item.w : Math.max(divider.a[1], divider.b[1]) * item.h;
      return off < radius && along > from - radius && along < to + radius ? [{ divider, distance: off, horizontal }] : [];
    }).sort((a, b) => a.distance - b.distance);
    const seen = new Set<string>(), ids: string[] = [];
    for (const { divider, horizontal } of candidates) {
      const parent = divider.regionId ?? "region-root";
      const key = `${parent}:${horizontal ? "horizontal" : "vertical"}`;
      if (seen.has(key)) continue;
      seen.add(key);
      ids.push(divider.id);
    }
    return ids.length ? { ids, distance: candidates[0].distance } : null;
  };
  const planSwipe = (source: BentoSpec, a: BentoPoint, b: BentoPoint, svg: SVGSVGElement, alt: boolean) => {
    const verticalSwipe = Math.abs(b[1] - a[1]) >= Math.abs(b[0] - a[0]);
    const horizontal = !verticalSwipe;
    const fixed = verticalSwipe ? a[0] : a[1];
    const low = Math.min(verticalSwipe ? a[1] : a[0], verticalSwipe ? b[1] : b[0]);
    const high = Math.max(verticalSwipe ? a[1] : a[0], verticalSwipe ? b[1] : b[0]);
    if (high - low < 0.001) return null;
    const crossed = source.regions.map((region) => ({ region, box: bounds(region) })).filter(({ box }) => {
      const [x0, y0, x1, y1] = box;
      const crossLow = verticalSwipe ? x0 : y0, crossHigh = verticalSwipe ? x1 : y1;
      const axisLow = verticalSwipe ? y0 : x0, axisHigh = verticalSwipe ? y1 : x1;
      return fixed > crossLow && fixed < crossHigh && axisHigh > low && axisLow < high;
    });
    if (!crossed.length) return null;
    const first = crossed[0].box;
    const level = snapLevel(fixed, horizontal, source, first, svg, alt);
    const cuts = crossed.filter(({ box }) => {
      const cross = horizontal ? (box[1] + box[3]) / 2 : (box[0] + box[2]) / 2;
      const [x0, y0, x1, y1] = box;
      const crossMin = horizontal ? y0 : x0, crossMax = horizontal ? y1 : x1;
      const axisLow = verticalSwipe ? y0 : x0, axisHigh = verticalSwipe ? y1 : x1;
      if (level <= crossMin || level >= crossMax || axisHigh <= low || axisLow >= high) return false;
      const before = screenDistance(svg, horizontal, horizontal ? y0 : x0, level, cross);
      const after = screenDistance(svg, horizontal, level, horizontal ? y1 : x1, cross);
      return before >= 40 && after >= 40;
    }).map(({ region, box }) => {
      const [x0, y0, x1, y1] = box;
      const cutA: BentoPoint = horizontal ? [x0, level] : [level, y0];
      const cutB: BentoPoint = horizontal ? [x1, level] : [level, y1];
      const ratio = horizontal ? (level - y0) / (y1 - y0) : (level - x0) / (x1 - x0);
      return { regionId: region.id, a: cutA, b: cutB, ratio };
    });
    return cuts.length ? { horizontal, level, cuts } : null;
  };
  const addSwipe = (source: BentoSpec, plan: ReturnType<typeof planSwipe>) => {
    if (!plan) return source;
    let next = source;
    for (const cut of plan.cuts) {
      const region = next.regions.find((candidate) => candidate.id === cut.regionId);
      if (!region) continue;
      const box = bounds(region), [x0, y0, x1, y1] = box;
      const a: BentoPoint = plan.horizontal ? [x0, plan.level] : [plan.level, y0];
      const b: BentoPoint = plan.horizontal ? [x1, plan.level] : [plan.level, y1];
      next = addBentoDivider(next, a, b, region.id);
    }
    return next;
  };
  const mutate = (next: BentoSpec, commit: boolean) => {
    const state = useStore.getState();
    if (commit) state.checkpoint();
    state.edit((project) => {
      const current = project.items.find((candidate) => candidate.id === item.id);
      if (current?.kind === "bento") setBento(current, state.t, next);
    }, false);
  };
  const commitNext = (source: BentoSpec, next: BentoSpec) => {
    if (next === source) return false;
    const state = useStore.getState();
    state.checkpoint();
    state.edit((project) => {
      const current = project.items.find((candidate) => candidate.id === item.id);
      if (current?.kind === "bento") setBento(current, state.t, next);
    }, false);
    return true;
  };
  const currentSpec = () => {
    const state = useStore.getState(), current = state.project.items.find((candidate) => candidate.id === item.id);
    return current?.kind === "bento" ? bentoAt(current, state.t - current.start) : spec;
  };
  const deleteDividerIds = (ids: string[]) => {
    const source = currentSpec();
    let next = source;
    for (const id of ids) next = removeBentoDivider(next, id);
    if (!commitNext(source, next)) return false;
    setSelectedDividerIds([]);
    return true;
  };
  const startDividerMove = (event: React.PointerEvent<SVGSVGElement>, dividerIds: string[]) => {
    event.stopPropagation();
    event.preventDefault();
    setSelectedDividerIds(dividerIds);
    const state = useStore.getState();
    const current = state.project.items.find((candidate) => candidate.id === item.id);
    if (current?.kind !== "bento") return;
    const startSpec = bentoAt(current, state.t - current.start);
    const originals = dividerIds.flatMap((id) => {
      const divider = startSpec.dividers.find((candidate) => candidate.id === id);
      if (!divider) return [];
      const horizontal = isHorizontal(divider), box = dividerParentBounds(startSpec, divider);
      return [{ divider, horizontal, low: horizontal ? box[1] : box[0], high: horizontal ? box[3] : box[2] }];
    });
    const svg = event.currentTarget;
    if (!originals.length) return;
    svg.focus();
    const pointerStart = svgPoint(svg, event.clientX, event.clientY);
    let checkpointed = false;
    const applyMove = (pointer: PointerEvent) => {
      const point = svgPoint(svg, pointer.clientX, pointer.clientY);
      if (Math.hypot((point[0] - pointerStart[0]) * item.w, (point[1] - pointerStart[1]) * item.h) < 8) return null;
      const raw = point;
      let next = startSpec;
      const mergeIds: string[] = [];
      for (const horizontal of [false, true]) {
        const group = originals.filter((line) => line.horizontal === horizontal);
        if (!group.length) continue;
        const low = Math.max(...group.map((line) => line.low));
        const high = Math.min(...group.map((line) => line.high));
        if (high < low) continue;
        const pointerLevel = horizontal ? raw[1] : raw[0];
        const excludedParents = new Set(group.map((line) =>
          `${line.divider.regionId ?? "region-root"}:${horizontal ? "horizontal" : "vertical"}`));
        const snapped = snapSharedLevel(pointerLevel, horizontal, startSpec, low, high, pointer.altKey, excludedParents);
        const level = constrainSharedLevel(snapped, horizontal, low, high);
        const dimension = horizontal ? item.h : item.w;
        const atLow = Math.abs(level - low) * dimension < 0.1;
        const atHigh = Math.abs(level - high) * dimension < 0.1;
        if (atLow || atHigh) {
          for (const line of group) {
            const edge = atLow ? line.low : line.high;
            if (Math.abs(edge - (atLow ? low : high)) * dimension < 0.1) mergeIds.push(line.divider.id);
          }
        }
        for (const line of group) next = moveBentoDivider(next, line.divider.id, level);
      }
      const changed = originals.some(({ divider }) => {
        const updated = next.dividers.find((candidate) => candidate.id === divider.id);
        return updated && Math.abs(dividerLevel(next, updated) - dividerLevel(startSpec, divider)) > 1e-6;
      });
      if (changed) {
        if (!checkpointed) { state.checkpoint(); checkpointed = true; }
        mutate(next, false);
      }
      setMovingDividerIds((ids) => ids.length === dividerIds.length && ids.every((id, index) => id === dividerIds[index]) ? ids : dividerIds);
      return { mergeIds };
    };
    const cleanup = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", cancel);
    };
    const move = (pointer: PointerEvent) => applyMove(pointer);
    const up = (pointer: PointerEvent) => {
      const result = applyMove(pointer);
      cleanup();
      setMovingDividerIds([]);
      if (!result) return;
      const source = currentSpec();
      let next = source;
      for (const id of result.mergeIds) next = removeBentoDivider(next, id);
      if (next !== source) {
        if (!checkpointed) state.checkpoint();
        mutate(next, false);
        setSelectedDividerIds([]);
      }
    };
    const cancel = () => {
      cleanup();
      setMovingDividerIds([]);
      if (checkpointed) state.undo();
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", cancel);
  };
  const startSwipe = (event: React.PointerEvent<SVGSVGElement>, start: BentoPoint) => {
    event.stopPropagation();
    event.preventDefault();
    setSelectedDividerIds([]);
    const svg = event.currentTarget, startClient: BentoPoint = [event.clientX, event.clientY];
    const source = currentSpec();
    let moved = false;
    setDrawing({ a: start, b: start, alt: event.altKey });
    const cleanup = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", cancel);
    };
    const move = (pointer: PointerEvent) => {
      const end = svgPoint(svg, pointer.clientX, pointer.clientY);
      if (Math.hypot(pointer.clientX - startClient[0], pointer.clientY - startClient[1]) >= 8) moved = true;
      if (moved) setDrawing({ a: start, b: end, alt: pointer.altKey });
    };
    const up = (pointer: PointerEvent) => {
      const end = svgPoint(svg, pointer.clientX, pointer.clientY);
      if (Math.hypot(pointer.clientX - startClient[0], pointer.clientY - startClient[1]) >= 8) moved = true;
      cleanup();
      if (moved) commitNext(source, addSwipe(source, planSwipe(source, start, end, svg, pointer.altKey)));
      setDrawing(null);
    };
    const cancel = () => { cleanup(); setDrawing(null); };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", cancel);
  };
  const evenDivider = (dividerId: string, svg: SVGSVGElement) => {
    const source = currentSpec(), divider = source.dividers.find((candidate) => candidate.id === dividerId);
    if (!divider) return;
    const horizontal = isHorizontal(divider), box = dividerParentBounds(source, divider);
    const [x0, y0, x1, y1] = box, level = dividerLevel(source, divider);
    const low = horizontal ? y0 : x0, high = horizontal ? y1 : x1;
    const cross = horizontal ? (x0 + x1) / 2 : (y0 + y1) / 2;
    const levels = source.dividers.filter((other) => other.id !== dividerId && isHorizontal(other) === horizontal).flatMap((other) => {
      const otherBox = dividerParentBounds(source, other), otherLevel = dividerLevel(source, other);
      const min = horizontal ? otherBox[0] : otherBox[1], max = horizontal ? otherBox[2] : otherBox[3];
      return cross >= min - 0.001 && cross <= max + 0.001 && otherLevel > low && otherLevel < high ? [otherLevel] : [];
    }).sort((a, b) => a - b);
    const before = levels.filter((candidate) => candidate < level - 0.001).at(-1) ?? low;
    const after = levels.find((candidate) => candidate > level + 0.001) ?? high;
    commitNext(source, moveBentoDivider(source, dividerId, (before + after) / 2));
    void svg;
  };
  const addKeyboardCut = (key: string, point: BentoPoint, alt: boolean) => {
    const source = currentSpec(), region = regionAt(point, source), svg = overlayRef.current;
    if (!region || !svg) return;
    const horizontal = key === "h", box = bounds(region), [x0, y0, x1, y1] = box;
    const level = snapLevel(horizontal ? point[1] : point[0], horizontal, source, box, svg, alt);
    const cross = horizontal ? (x0 + x1) / 2 : (y0 + y1) / 2;
    const low = horizontal ? y0 : x0, high = horizontal ? y1 : x1;
    if (screenDistance(svg, horizontal, low, level, cross) < 40 || screenDistance(svg, horizontal, level, high, cross) < 40) return;
    const a: BentoPoint = horizontal ? [x0, level] : [level, y0];
    const b: BentoPoint = horizontal ? [x1, level] : [level, y1];
    commitNext(source, addBentoDivider(source, a, b, region.id));
  };
  const splitRegion = (point: BentoPoint, count: number, rows: boolean) => {
    const source = currentSpec(), region = regionAt(point, source), svg = overlayRef.current;
    if (!region || !svg) return;
    const [x0, y0, x1, y1] = bounds(region), horizontal = rows;
    if (screenDistance(svg, horizontal, horizontal ? y0 : x0, horizontal ? y1 : x1, horizontal ? (x0 + x1) / 2 : (y0 + y1) / 2) / count < 40) return;
    let next = source;
    for (let index = 1; index < count; index++) {
      const level = horizontal ? y0 + ((y1 - y0) * index) / count : x0 + ((x1 - x0) * index) / count;
      const cross = horizontal ? (x0 + x1) / 2 : (y0 + y1) / 2;
      const target = next.regions.find((candidate) => {
        const [cx0, cy0, cx1, cy1] = bounds(candidate);
        return horizontal ? level > cy0 + 0.001 && level < cy1 - 0.001 && cross > cx0 && cross < cx1
          : level > cx0 + 0.001 && level < cx1 - 0.001 && cross > cy0 && cross < cy1;
      });
      if (!target) continue;
      const [cx0, cy0, cx1, cy1] = bounds(target);
      next = addBentoDivider(next, horizontal ? [cx0, level] : [level, cy0], horizontal ? [cx1, level] : [level, cy1], target.id);
    }
    commitNext(source, next);
  };
  const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!editing) return;
    const point = svgPoint(event.currentTarget, event.clientX, event.clientY);
    mouseRef.current = point;
    const hit = dividerHit(event.currentTarget, event.clientX, event.clientY, 14);
    const ids = hit?.ids ?? [];
    setHoveredDividerIds((current) => current.join() === ids.join() ? current : ids);
  };
  const pointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!editing || event.button !== 0) return;
    event.stopPropagation();
    const svg = event.currentTarget, point = svgPoint(svg, event.clientX, event.clientY);
    svg.setPointerCapture(event.pointerId);
    mouseRef.current = point;
    const region = regionAt(point, spec);
    if (region) useStore.getState().setUI({ bentoRegion: region.id });
    const hit = dividerHit(svg, event.clientX, event.clientY, event.pointerType === "touch" ? 28 : 14);
    if (hit) startDividerMove(event, hit.ids);
    else startSwipe(event, point);
  };
  useEffect(() => {
    if (!editing) { setSelectedDividerIds([]); setHoveredDividerIds([]); setMovingDividerIds([]); mouseRef.current = null; return; }
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (target.closest('input,textarea,select,[contenteditable="true"]')) return;
      if (event.ctrlKey || event.metaKey) return;
      if (event.key === "Escape") { setSelectedDividerIds([]); return; }
      if (event.key === "Delete" || event.key === "Backspace") {
        if (selectedDividerIds.length && deleteDividerIds(selectedDividerIds)) { event.preventDefault(); event.stopImmediatePropagation(); }
        return;
      }
      const key = event.key.toLowerCase(), point = mouseRef.current;
      if (!point) return;
      if (key === "h" || key === "v") {
        event.preventDefault(); event.stopImmediatePropagation();
        addKeyboardCut(key, point, event.altKey);
      } else if (key === "3" || key === "4") {
        event.preventDefault(); event.stopImmediatePropagation();
        splitRegion(point, Number(key), event.shiftKey);
      }
    };
    addEventListener("keydown", onKeyDown, true);
    return () => removeEventListener("keydown", onKeyDown, true);
  }, [editing, selectedDividerIds, item.id]);
  const drawingPlan = drawing && overlayRef.current ? planSwipe(spec, drawing.a, drawing.b, overlayRef.current, drawing.alt) : null;
  const hoveredHasHorizontal = hoveredDividerIds.some((id) => {
    const divider = spec.dividers.find((candidate) => candidate.id === id);
    return divider ? isHorizontal(divider) : false;
  });
  const hoveredHasVertical = hoveredDividerIds.some((id) => {
    const divider = spec.dividers.find((candidate) => candidate.id === id);
    return divider ? !isHorizontal(divider) : false;
  });
  const dividerCursor = hoveredHasHorizontal && hoveredHasVertical ? "move"
    : hoveredHasVertical ? "col-resize" : hoveredHasHorizontal ? "row-resize" : "crosshair";
  return (
    <svg ref={overlayRef} tabIndex={editing ? 0 : undefined} aria-keyshortcuts="H V 3 4 Delete Backspace" viewBox={`0 0 ${item.w} ${item.h}`} preserveAspectRatio="none"
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", overflow: "visible", pointerEvents: editing ? "auto" : "none", cursor: drawing ? "crosshair" : dividerCursor, touchAction: "none" }}
      aria-label={editing ? "Bento Slice mode. Drag across cells to cut, drag a divider to resize, double-click to even, and drag to an edge to merge." : "Bento grid"}
      onPointerDown={pointerDown} onPointerMove={handlePointerMove} onPointerLeave={() => { setHoveredDividerIds([]); mouseRef.current = null; }}
      onDoubleClick={(event) => {
        if (!editing) return;
        const hit = dividerHit(event.currentTarget, event.clientX, event.clientY);
        if (hit) { event.preventDefault(); event.stopPropagation(); evenDivider(hit.ids[0], event.currentTarget); }
      }}
      onContextMenu={(event) => { if (editing) { event.preventDefault(); event.stopPropagation(); } }}>
      <defs>
        {clipCells && <clipPath id={clipId}><path d={frameD} /></clipPath>}
        {regions.map((region, index) => <Fragment key={region.id}>
          <clipPath id={`${clipId}-region-${index}`} clipPathUnits="userSpaceOnUse">
            <path d={`${region.outlinePoints.map(([x, y], pointIndex) => `${pointIndex ? "L" : "M"}${x * item.w - region.x} ${y * item.h - region.y}`).join("")}Z`} />
          </clipPath>
          {region.frame && region.imageId && <clipPath id={`${clipId}-image-${index}`} clipPathUnits="userSpaceOnUse">
            <path d={region.d} clipRule={region.evenodd ? "evenodd" : "nonzero"} />
          </clipPath>}
        </Fragment>)}
      </defs>
      {editing && <rect width={item.w} height={item.h} fill="transparent" pointerEvents="all" />}
      <g clipPath={clipCells ? `url(#${clipId})` : undefined}>
        {regions.map((region, index) => {
          const image = region.frame && region.imageId ? imageUrls.get(region.imageId) : undefined;
          return <g key={region.id} clipPath={`url(#${clipId}-region-${index})`} onPointerDown={() => {
            if (editing) useStore.getState().setUI({ bentoRegion: region.id });
          }} transform={`translate(${region.x} ${region.y})`}>
            {image && <image href={image} x={0} y={0} width={region.w} height={region.h}
              preserveAspectRatio={region.imageFit === "contain" ? "xMidYMid meet" : "xMidYMid slice"}
              clipPath={`url(#${clipId}-image-${index})`} />}
            <path d={region.d} fill={image ? "none" : region.hollow ? "transparent" : region.fill} fillRule={region.evenodd ? "evenodd" : "nonzero"}
              stroke={spec.style !== "technical" && region.hollow && drawingStrokes == null ? spec.lineColor : "none"} strokeOpacity={lineOpacity}
              strokeWidth={spec.lineWidth} strokeLinejoin="round" strokeLinecap="round" />
            {spec.style === "technical" && !isDrawing && region.pencilStrokes.map((stroke, index) =>
              <path key={index} d={stroke.d} fill={spec.lineColor} opacity={lineOpacity} />)}
          </g>;
        })}
      </g>
      {spec.style === "technical" && !isDrawing && <g pointerEvents="none">
        {bentoPencilStrokes(spec, item.w, item.h).map((stroke) => <path key={stroke.id} d={stroke.d} fill={spec.lineColor} opacity={lineOpacity} />)}
      </g>}
      {spec.style !== "technical" && !isDrawing && <g fill="none" stroke={spec.lineColor} strokeOpacity={lineOpacity} strokeWidth={spec.lineWidth} pointerEvents="none" strokeLinejoin="round" strokeLinecap="round">
        <path d={shapeD({ type: "rect", round: spec.style === "rounded" ? spec.roundness : 0 }, item.w, item.h, local).d} />
        {spec.dividers.map((divider) => <path key={divider.id} d={`M${divider.a[0] * item.w} ${divider.a[1] * item.h}L${divider.b[0] * item.w} ${divider.b[1] * item.h}`} />)}
      </g>}
      {drawingStrokes && <g fill="none" stroke={spec.lineColor} strokeOpacity={lineOpacity} strokeWidth={spec.lineWidth} pointerEvents="none" strokeLinejoin="round" strokeLinecap="butt">
        {drawingStrokes.map((d, index) => d && <path key={index} d={d} />)}
      </g>}
      {editing && <g fill="none" stroke="transparent" strokeWidth={18} pointerEvents="stroke" vectorEffect="non-scaling-stroke">
        {spec.dividers.map((divider) => <path key={divider.id} d={`M${divider.a[0] * item.w} ${divider.a[1] * item.h}L${divider.b[0] * item.w} ${divider.b[1] * item.h}`} />)}
      </g>}
      {editing && <g fill="none" pointerEvents="none">
        {spec.dividers.map((divider) => {
          const a: BentoPoint = [divider.a[0] * item.w, divider.a[1] * item.h], b: BentoPoint = [divider.b[0] * item.w, divider.b[1] * item.h];
          const active = hoveredDividerIds.includes(divider.id) || selectedDividerIds.includes(divider.id);
          return active ? <path key={divider.id} d={`M${a[0]} ${a[1]}L${b[0]} ${b[1]}`} stroke="#2864ff" strokeWidth={Math.max(6, spec.lineWidth + 2)} /> : null;
        })}
      </g>}
      {movingDividerIds.length > 0 && <g pointerEvents="none" fontFamily="system-ui, sans-serif" fontSize={18} fontWeight={600} textAnchor="middle">
        {movingDividerIds.flatMap((id) => {
          const divider = spec.dividers.find((candidate) => candidate.id === id);
          if (!divider) return [];
          const horizontal = isHorizontal(divider), box = dividerParentBounds(spec, divider);
          const low = horizontal ? box[1] : box[0], high = horizontal ? box[3] : box[2];
          const level = dividerLevel(spec, divider);
          const ratio = Math.round((level - low) / (high - low || 1) * 100);
          const x = horizontal ? item.w / 2 : level * item.w, y = horizontal ? level * item.h : item.h / 2;
          const label = ratio <= 1 || ratio >= 99 ? "Merge" : `${ratio} / ${100 - ratio}`;
          return [<g key={id}>
            <rect x={x - 45} y={y - 15} width={90} height={30} rx={5} fill="#17202b" />
            <text x={x} y={y + 6} fill="#fff">{label}</text>
          </g>];
        })}
        {(() => {
          const vertical = movingDividerIds.map((id) => spec.dividers.find((divider) => divider.id === id)).find((divider) => divider && !isHorizontal(divider));
          const horizontal = movingDividerIds.map((id) => spec.dividers.find((divider) => divider.id === id)).find((divider) => divider && isHorizontal(divider));
          if (!vertical || !horizontal) return null;
          return <circle cx={dividerLevel(spec, vertical) * item.w} cy={dividerLevel(spec, horizontal) * item.h} r={13} fill="#2864ff" />;
        })()}
      </g>}
      {drawingPlan && <g pointerEvents="none" fontFamily="system-ui, sans-serif" fontSize={12} textAnchor="middle">
        {drawingPlan.cuts.map((cut, index) => {
          const x = (cut.a[0] + cut.b[0]) * item.w / 2, y = (cut.a[1] + cut.b[1]) * item.h / 2;
          const first = Math.round(cut.ratio * 100), second = 100 - first;
          return <g key={`${cut.regionId}-${index}`}>
            <path d={`M${cut.a[0] * item.w} ${cut.a[1] * item.h}L${cut.b[0] * item.w} ${cut.b[1] * item.h}`} stroke="#2864ff" strokeWidth={2} strokeDasharray="7 4" />
            <rect x={x - 32} y={y - 11} width={64} height={22} rx={5} fill="#2864ff" />
            <text x={x} y={y + 4} fill="#fff">{first} / {second}</text>
          </g>;
        })}
      </g>}
      {drawing && !drawingPlan && <path d={`M${drawing.a[0] * item.w} ${drawing.a[1] * item.h}L${drawing.b[0] * item.w} ${drawing.b[1] * item.h}`} fill="none" stroke="#2864ff" strokeWidth={2} strokeDasharray="7 4" pointerEvents="none" />}
    </svg>
  );
}
export function ParticlesView({ item, local }: { item: Item; local: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !item.particles) return;
    const q = Math.min(1, 1400 / Math.max(item.w, item.h)); // keep the canvas light
    c.width = Math.round(item.w * q); c.height = Math.round(item.h * q);
    const g = c.getContext("2d")!;
    g.setTransform(q, 0, 0, q, 0, 0); g.clearRect(0, 0, item.w, item.h);
    drawParticles(g, particlesAt(item.particles, item.w, item.h, local, item.end - item.start));
  });
  return <canvas ref={ref} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }} />;
}

/* ---------------- SVG import: each part becomes a shape you can edit and morph ---------------- */
const hex = (c: string) => {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c);
  return m ? "#" + [m[1], m[2], m[3]].map((x) => (+x).toString(16).padStart(2, "0")).join("") : /^#[0-9a-f]{6}$/i.test(c) ? c : null;
};
export async function importSVG() {
  const file = await new Promise<File | null>((res) => { const inp = document.createElement("input"); inp.type = "file"; inp.accept = /Android/i.test(navigator.userAgent) ? "image/svg+xml" : ".svg,image/svg+xml"; inp.onchange = () => res(inp.files?.[0] ?? null); inp.click(); });
  if (!file) return;
  const holder = document.createElement("div");
  holder.style.cssText = "position:fixed;left:-99999px;top:0;width:1000px;height:1000px;visibility:hidden";
  holder.innerHTML = await file.text();
  document.body.appendChild(holder);
  const svg = holder.querySelector("svg");
  const parts: { name: string; rings: [number, number][][]; bbox: { x: number; y: number; w: number; h: number }; fill: string; stroke?: { width: number; color: string } }[] = [];
  try {
    if (!svg) throw new Error("no svg");
    const els = [...svg.querySelectorAll<SVGGeometryElement>("path, rect, circle, ellipse, polygon, polyline")].slice(0, 80);
    for (const el of els) {
      const st = getComputedStyle(el), m = el.getCTM(), rm = svg.getCTM();
      if (!m || st.display === "none") continue;
      const toRoot = rm ? rm.inverse().multiply(m) : m;
      const L = el.getTotalLength(), steps = Math.min(600, Math.max(40, Math.round(L / 2))), step = L / steps;
      const rings: [number, number][][] = [];
      let ring: [number, number][] = [], prev: DOMPoint | null = null;
      for (let i = 0; i <= steps; i++) {
        const p = el.getPointAtLength(i * step);
        // a jump means a new part of the path (letters with holes, separate pieces)
        if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) > step * 3 && ring.length > 2) { rings.push(ring); ring = []; }
        const q = new DOMPoint(p.x, p.y).matrixTransform(toRoot);
        ring.push([q.x, q.y]); prev = p;
      }
      if (ring.length > 2) rings.push(ring);
      if (!rings.length) continue;
      const xs = rings.flat().map((p) => p[0]), ys = rings.flat().map((p) => p[1]);
      const bbox = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(1, Math.max(...xs) - Math.min(...xs)), h: Math.max(1, Math.max(...ys) - Math.min(...ys)) };
      const fill = st.fill && st.fill !== "none" ? hex(st.fill) ?? "#111111" : "transparent";
      const sw = parseFloat(st.strokeWidth) || 0, sc = st.stroke && st.stroke !== "none" ? hex(st.stroke) : null;
      parts.push({ name: el.id || el.tagName, rings, bbox, fill, stroke: sc && sw ? { width: sw / 2, color: sc } : undefined });
    }
  } catch { /* handled below */ }
  holder.remove();
  if (!parts.length) { useStore.getState().toast("No shapes found in that SVG"); return; }
  // fit the whole drawing into the canvas (70% of it), keeping its proportions
  const X0 = Math.min(...parts.map((q) => q.bbox.x)), Y0 = Math.min(...parts.map((q) => q.bbox.y));
  const X1 = Math.max(...parts.map((q) => q.bbox.x + q.bbox.w)), Y1 = Math.max(...parts.map((q) => q.bbox.y + q.bbox.h));
  const { project, t, edit, select, toast } = useStore.getState();
  const k = Math.min((project.width * 0.7) / (X1 - X0), (project.height * 0.7) / (Y1 - Y0));
  const ox = project.width / 2 - ((X0 + X1) / 2) * k, oy = project.height / 2 - ((Y0 + Y1) / 2) * k;
  const start = Math.max(0, Math.min(t, project.duration)), end = start + 3, ids: string[] = [];
  edit((p) => {
    let { trackId } = placeItem(p, "video", start, end, undefined, () => uid("V"));
    parts.forEach((q, i) => {
      const spec: ShapeSpec = { type: "path", rings: q.rings.map((r) => r.map(([x, y]) => [Math.round(((x - q.bbox.x) / q.bbox.w) * 1e4) / 1e4, Math.round(((y - q.bbox.y) / q.bbox.h) * 1e4) / 1e4] as [number, number])) };
      if (i > 0) trackId = insertAbove(p, trackId);
      const id = uid("item"); ids.push(id);
      p.items.push({ id, name: `${file.name.replace(/\.svg$/i, "")} ${i + 1}`, kind: "shape", shape: spec, trackId, start, end, w: Math.round(q.bbox.w * k), h: Math.round(q.bbox.h * k), fill: q.fill, stroke: q.stroke ? { width: q.stroke.width * k, color: q.stroke.color } : undefined, tint: "--blue", keys: {},
        base: { x: Math.round(ox + (q.bbox.x + q.bbox.w / 2) * k), y: Math.round(oy + (q.bbox.y + q.bbox.h / 2) * k), z: 0, rx: 0, ry: 0, rz: 0, scale: 1, opacity: 1 } } as Item);
    });
  });
  if (ids.length) { useStore.getState().selectMany(ids); }
  else select(null);
  toast(`${parts.length} shape${parts.length === 1 ? "" : "s"} imported`);
}
/** A new track right above another (each SVG part gets its own, later parts in front). */
function insertAbove(p: Project, trackId: string): string {
  const i = p.tracks.findIndex((t) => t.id === trackId);
  let n = 1; while (p.tracks.some((t) => t.id === `V${n}`)) n++;
  const id = `V${n}`;
  p.tracks.splice(Math.max(0, i), 0, { id, name: `Track ${n}`, kind: "video", parent: p.tracks[i]?.parent });
  return id;
}
