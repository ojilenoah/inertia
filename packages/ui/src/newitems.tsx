import { useEffect, useRef, useState } from "react";
import type { BentoSpec, Item, Project, ShapeSpec } from "@moshion/engine";
import { BENTO_DEFAULTS, PARTICLE_DEFAULTS, addBentoDivider, bentoAt, bentoPencilStrokes, bentoRegionLayouts, bentoStrokePaths, chartProgress, chartSVG, moveBentoDivider, particlesAt, placeItem, removeBentoDivider, setBento, shapeD, subLine, uid } from "@moshion/engine";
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
export function BentoView({ item, local, draw }: { item: Item; local: number; draw?: number }) {
  const spec = bentoAt(item, local);
  const regions = bentoRegionLayouts(spec, item.w, item.h, local);
  const drawingStrokes = draw != null && draw < 1
    ? bentoStrokePaths(spec, item.w, item.h).map((points, i) => {
      const progress = Math.max(0, Math.min(1, draw * (spec.dividers.length + 1) - i));
      const visible = subLine(points, 0, progress);
      return visible.map(([x, y], index) => `${index ? "L" : "M"}${x} ${y}`).join("");
    })
    : null;
  const selected = useStore((s) => s.selected === item.id);
  const editing = selected;
  const [drawing, setDrawing] = useState<{ a: BentoPoint; b: BentoPoint } | null>(null);
  const [hover, setHover] = useState<{ ids: string[]; part: "line" | "a" | "b" | "intersection"; point?: BentoPoint; radius: number } | null>(null);
  const [selectedDividerIds, setSelectedDividerIds] = useState<string[]>([]);
  const [drawingTarget, setDrawingTarget] = useState<{ dividerId?: string; edge?: "top" | "right" | "bottom" | "left" } | null>(null);
  const clipId = `bento-frame-${item.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  const clipCells = spec.style === "rounded";
  const frameD = shapeD({ type: "rect", round: spec.style === "rounded" ? spec.roundness : 0 }, item.w, item.h, local).d;
  const lineOpacity = Math.max(0, Math.min(1, spec.lineOpacity ?? 1));
  const previewPencil = drawing && spec.style === "technical"
    ? bentoPencilStrokes({ ...spec, dividers: [...spec.dividers, { id: "preview", a: drawing.a, b: drawing.b }] }, item.w, item.h)
      .filter((stroke) => stroke.id.startsWith("preview-"))
    : [];
  const mutate = (next: BentoSpec, commit: boolean) => {
    const state = useStore.getState();
    if (commit) state.checkpoint();
    state.edit((project) => {
      const current = project.items.find((candidate) => candidate.id === item.id);
      if (current?.kind === "bento") setBento(current, state.t, next);
    }, false);
  };
  const deleteDividerIds = (ids: string[]) => {
    const state = useStore.getState();
    const current = state.project.items.find((candidate) => candidate.id === item.id);
    if (current?.kind !== "bento") return false;
    let next = bentoAt(current, state.t - current.start);
    const original = next;
    for (const id of ids) next = removeBentoDivider(next, id);
    if (next === original) return false;
    state.checkpoint();
    state.edit((project) => {
      const target = project.items.find((candidate) => candidate.id === item.id);
      if (target?.kind === "bento") setBento(target, state.t, next);
    }, false);
    setSelectedDividerIds((selectedIds) => selectedIds.filter((id) => !ids.includes(id)));
    return true;
  };
  useEffect(() => {
    if (!editing || !selectedDividerIds.length) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setSelectedDividerIds([]); return; }
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (!deleteDividerIds(selectedDividerIds)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    addEventListener("keydown", onKeyDown, true);
    return () => removeEventListener("keydown", onKeyDown, true);
  }, [editing, selectedDividerIds, item.id]);
  useEffect(() => {
    if (!editing) setSelectedDividerIds([]);
  }, [editing]);
  const svgPoint = (svg: SVGSVGElement, clientX: number, clientY: number): BentoPoint => {
    const matrix = svg.getScreenCTM();
    if (!matrix) return [0.5, 0.5];
    const p = svg.createSVGPoint();
    p.x = clientX; p.y = clientY;
    const localPoint = p.matrixTransform(matrix.inverse());
    return [Math.max(0, Math.min(1, localPoint.x / item.w)), Math.max(0, Math.min(1, localPoint.y / item.h))];
  };
  type Edge = "top" | "right" | "bottom" | "left";
  const bounds = (region: BentoSpec["regions"][number]): [number, number, number, number] => {
    const xs = region.points.map((point) => point[0]), ys = region.points.map((point) => point[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  const edgeAt = (point: BentoPoint, box: [number, number, number, number], rect: DOMRect) => {
    const [x0, y0, x1, y1] = box;
    const edges: [Edge, number][] = [
      ["left", Math.abs(point[0] - x0) * rect.width],
      ["right", Math.abs(x1 - point[0]) * rect.width],
      ["top", Math.abs(point[1] - y0) * rect.height],
      ["bottom", Math.abs(y1 - point[1]) * rect.height],
    ];
    return edges.reduce((a, b) => b[1] < a[1] ? b : a);
  };
  const nearestRegionAt = (point: BentoPoint, rect: DOMRect) => {
    let best: { region: BentoSpec["regions"][number]; distance: number } | null = null;
    for (const region of spec.regions) {
      const [, distance] = edgeAt(point, bounds(region), rect);
      if (distance <= 18 && (!best || distance < best.distance)) best = { region, distance };
    }
    return best?.region ?? null;
  };
  const oppositeEdge = (edge: Edge): Edge => ({ left: "right", right: "left", top: "bottom", bottom: "top" } as Record<Edge, Edge>)[edge];
  const isHorizontal = (divider: BentoSpec["dividers"][number]) => Math.abs(divider.a[1] - divider.b[1]) <= Math.abs(divider.a[0] - divider.b[0]);
  const snapLevel = (value: number, horizontal: boolean, source: BentoSpec, regionId: string, excludeId?: string) => {
    const parent = source.regions.find((region) => region.id === regionId);
    if (!parent) return value;
    const [x0, y0, x1, y1] = bounds(parent), low = horizontal ? y0 : x0, high = horizontal ? y1 : x1;
    const candidates: number[] = [low, high];
    for (const cut of source.dividers) {
      if (cut.id === excludeId) continue;
      for (const point of [cut.a, cut.b]) {
        const onParentEdge = horizontal
          ? (Math.abs(point[0] - x0) < 0.002 || Math.abs(point[0] - x1) < 0.002)
          : (Math.abs(point[1] - y0) < 0.002 || Math.abs(point[1] - y1) < 0.002);
        const level = horizontal ? point[1] : point[0];
        if (onParentEdge && level >= low && level <= high) candidates.push(level);
      }
    }
    const nearestVertex = candidates.reduce((a, b) => Math.abs(b - value) < Math.abs(a - value) ? b : a);
    const tolerance = (high - low) * 0.045;
    return Math.max(low, Math.min(high, Math.abs(nearestVertex - value) <= tolerance ? nearestVertex : Math.round(value * 100) / 100));
  };
  const pointOnEdge = (edge: Edge, level: number, box: [number, number, number, number]): BentoPoint => {
    const [x0, y0, x1, y1] = box;
    if (edge === "left") return [x0, level];
    if (edge === "right") return [x1, level];
    if (edge === "top") return [level, y0];
    return [level, y1];
  };
  const addCut = (a: BentoPoint, b: BentoPoint, regionId?: string) => {
    const next = addBentoDivider(spec, a, b, regionId);
    if (next !== spec) mutate(next, true);
  };
  const addCutThroughCells = (start: BentoPoint, end: BentoPoint, vertical: boolean) => {
    const fixed = vertical ? start[0] : start[1];
    const low = Math.min(vertical ? start[1] : start[0], vertical ? end[1] : end[0]);
    const high = Math.max(vertical ? start[1] : start[0], vertical ? end[1] : end[0]);
    const cells = spec.regions.map((region) => ({ region, box: bounds(region) }))
      .filter(({ box }) => {
        const [x0, y0, x1, y1] = box;
        const crossMin = vertical ? x0 : y0, crossMax = vertical ? x1 : y1;
        const axisMin = vertical ? y0 : x0, axisMax = vertical ? y1 : x1;
        return fixed > crossMin + 0.001 && fixed < crossMax - 0.001 &&
          axisMin >= low - 0.001 && axisMax <= high + 0.001 && axisMax - axisMin > 0.001;
      })
      .sort((a, b) => vertical ? a.box[1] - b.box[1] : a.box[0] - b.box[0]);
    let next = spec;
    for (const { region } of cells) {
      const current = next.regions.find((candidate) => candidate.id === region.id);
      if (!current) continue;
      const [x0, y0, x1, y1] = bounds(current);
      const a: BentoPoint = vertical ? [fixed, y0] : [x0, fixed];
      const b: BentoPoint = vertical ? [fixed, y1] : [x1, fixed];
      next = addBentoDivider(next, a, b, current.id);
    }
    if (next !== spec) mutate(next, true);
  };
  const startDividerMove = (event: React.PointerEvent<SVGElement>, dividerIds: string[]) => {
    event.stopPropagation();
    event.preventDefault();
    setSelectedDividerIds(dividerIds);
    const state = useStore.getState();
    const startSpec = bentoAt(state.project.items.find((candidate) => candidate.id === item.id) ?? item, state.t - item.start);
    const svg = event.currentTarget.ownerSVGElement ?? event.currentTarget as SVGSVGElement;
    if (!svg) return;
    svg.focus();
    const originals = dividerIds.map((id) => startSpec.dividers.find((divider) => divider.id === id)).filter((divider) => !!divider);
    if (!originals.length) return;
    const startPoint = svgPoint(svg, event.clientX, event.clientY);
    const pointerStart = [event.clientX, event.clientY];
    let moved = false;
    const move = (pointer: PointerEvent) => {
      if (!moved && Math.hypot(pointer.clientX - pointerStart[0], pointer.clientY - pointerStart[1]) < 3) return;
      if (!moved) { moved = true; state.checkpoint(); }
      const raw = svgPoint(svg, pointer.clientX, pointer.clientY);
      let next = startSpec;
      for (const original of originals) {
        const horizontal = isHorizontal(original);
        const pointerDelta = horizontal ? raw[1] - startPoint[1] : raw[0] - startPoint[0];
        const startLevel = horizontal ? original.a[1] : original.a[0];
        const regionId = original.regionId ?? "region-root";
        const level = snapLevel(startLevel + pointerDelta, horizontal, next, regionId, original.id);
        next = moveBentoDivider(next, original.id, level);
      }
      mutate(next, false);
    };
    const up = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", up);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
  };
  const beginDividerDraw = (event: React.PointerEvent<SVGElement>, regionId?: string) => {
    if (!editing) return;
    event.stopPropagation();
    if (event.button !== 2) return;
    event.preventDefault();
    setSelectedDividerIds([]);
    setDrawingTarget(null);
    const svg = event.currentTarget.ownerSVGElement ?? event.currentTarget as SVGSVGElement;
    const rawStart = svgPoint(svg, event.clientX, event.clientY), rect = svg.getBoundingClientRect();
    const region = (regionId && spec.regions.find((candidate) => candidate.id === regionId)) ?? nearestRegionAt(rawStart, rect);
    if (!region) return;
    const parentId = region.id, sourceBox = bounds(region), [edge, distance] = edgeAt(rawStart, sourceBox, rect);
    if (distance > 18) return;
    const globalBox: [number, number, number, number] = [0, 0, 1, 1];
    const outerEdge = edge === "top" ? Math.abs(sourceBox[1]) < 0.002
      : edge === "bottom" ? Math.abs(sourceBox[3] - 1) < 0.002
        : edge === "left" ? Math.abs(sourceBox[0]) < 0.002
          : Math.abs(sourceBox[2] - 1) < 0.002;
    const globalCut = outerEdge;
    const horizontal = edge === "left" || edge === "right";
    const level = snapLevel(horizontal ? rawStart[1] : rawStart[0], horizontal, spec, parentId);
    const targetEdge = oppositeEdge(edge);
    const localA = pointOnEdge(edge, level, sourceBox);
    const localB = pointOnEdge(targetEdge, level, sourceBox);
    const globalStartEdge: Edge = horizontal ? "left" : "top";
    const globalEndEdge = oppositeEdge(globalStartEdge);
    const globalA = pointOnEdge(globalStartEdge, level, globalBox);
    const globalB = pointOnEdge(globalEndEdge, level, globalBox);
    const crossedRegionEdge = (raw: BentoPoint) => targetEdge === "bottom" ? sourceBox[3] < 1 - 0.002 && raw[1] > sourceBox[3]
      : targetEdge === "top" ? sourceBox[1] > 0.002 && raw[1] < sourceBox[1]
        : targetEdge === "right" ? sourceBox[2] < 1 - 0.002 && raw[0] > sourceBox[2]
          : sourceBox[0] > 0.002 && raw[0] < sourceBox[0];
    let spansGrid = globalCut;
    const start = { a: spansGrid ? globalA : localA, b: spansGrid ? globalB : localA };
    setDrawing(start);
    const move = (pointer: PointerEvent) => {
      if (crossedRegionEdge(svgPoint(svg, pointer.clientX, pointer.clientY))) spansGrid = true;
      setDrawing({ a: spansGrid ? globalA : localA, b: spansGrid ? globalB : localB });
    };
    const up = (pointer: PointerEvent) => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", cancel);
      const raw = svgPoint(svg, pointer.clientX, pointer.clientY);
      if (crossedRegionEdge(raw)) spansGrid = true;
      const endDistance = targetEdge === "left" ? Math.abs(raw[0] - sourceBox[0]) * rect.width
        : targetEdge === "right" ? Math.abs(sourceBox[2] - raw[0]) * rect.width
          : targetEdge === "top" ? Math.abs(raw[1] - sourceBox[1]) * rect.height
            : Math.abs(sourceBox[3] - raw[1]) * rect.height;
      if (spansGrid) {
        if (endDistance <= 12 || crossedRegionEdge(raw)) addCut(globalA, globalB);
      } else if (endDistance <= 12) {
        addCut(localA, localB, parentId);
      }
      setDrawing(null);
      setDrawingTarget(null);
    };
    const cancel = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", cancel);
      setDrawing(null);
      setDrawingTarget(null);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", cancel);
  };
  const beginDividerDrawFromLine = (event: React.PointerEvent<SVGPathElement>, dividerId: string) => {
    if (!editing || event.button !== 2) return;
    event.stopPropagation();
    event.preventDefault();
    setSelectedDividerIds([]);
    const source = spec.dividers.find((divider) => divider.id === dividerId);
    const svg = event.currentTarget.ownerSVGElement;
    if (!source || !svg) return;
    const rect = svg.getBoundingClientRect();
    const point = svgPoint(svg, event.clientX, event.clientY);
    const sourceHorizontal = isHorizontal(source);
    const sourceMin = sourceHorizontal
      ? Math.min(source.a[0], source.b[0])
      : Math.min(source.a[1], source.b[1]);
    const sourceMax = sourceHorizontal
      ? Math.max(source.a[0], source.b[0])
      : Math.max(source.a[1], source.b[1]);
    const start: BentoPoint = sourceHorizontal
      ? [Math.max(sourceMin, Math.min(sourceMax, point[0])), source.a[1]]
      : [source.a[0], Math.max(sourceMin, Math.min(sourceMax, point[1]))];
    const vertical = sourceHorizontal;
    const startAxis = vertical ? start[1] : start[0];
    const axisPixels = vertical ? rect.height : rect.width;
    const candidates: { coordinate: number; dividerId?: string; edge?: Edge }[] = vertical
      ? [{ coordinate: 0, edge: "top" }, { coordinate: 1, edge: "bottom" }]
      : [{ coordinate: 0, edge: "left" }, { coordinate: 1, edge: "right" }];
    for (const divider of spec.dividers) {
      if (divider.id === source.id || isHorizontal(divider) !== sourceHorizontal) continue;
      const min = sourceHorizontal ? Math.min(divider.a[0], divider.b[0]) : Math.min(divider.a[1], divider.b[1]);
      const max = sourceHorizontal ? Math.max(divider.a[0], divider.b[0]) : Math.max(divider.a[1], divider.b[1]);
      const cross = vertical ? start[0] : start[1];
      if (cross < min - 0.001 || cross > max + 0.001) continue;
      candidates.push({ coordinate: vertical ? divider.a[1] : divider.a[0], dividerId: divider.id });
    }
    const pointAt = (coordinate: number): BentoPoint => vertical ? [start[0], coordinate] : [coordinate, start[1]];
    const nearestTarget = (coordinate: number) => {
      const direction = Math.sign(coordinate - startAxis);
      if (!direction) return null;
      let best: { coordinate: number; dividerId?: string; edge?: Edge; distance: number } | null = null;
      for (const candidate of candidates) {
        if ((candidate.coordinate - startAxis) * direction <= 0.001) continue;
        const distance = Math.abs(candidate.coordinate - coordinate) * axisPixels;
        if (distance <= 12 && (!best || distance < best.distance)) best = { ...candidate, distance };
      }
      return best;
    };
    const update = (clientX: number, clientY: number) => {
      const raw = svgPoint(svg, clientX, clientY);
      const coordinate = vertical ? raw[1] : raw[0];
      const target = nearestTarget(coordinate);
      setDrawing({ a: start, b: pointAt(target ? target.coordinate : coordinate) });
      setDrawingTarget(target ? { dividerId: target.dividerId, edge: target.edge } : null);
      return target;
    };
    setDrawing({ a: start, b: start });
    setDrawingTarget(null);
    const move = (pointer: PointerEvent) => { update(pointer.clientX, pointer.clientY); };
    const up = (pointer: PointerEvent) => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", cancel);
      const raw = svgPoint(svg, pointer.clientX, pointer.clientY);
      const target = nearestTarget(vertical ? raw[1] : raw[0]);
      if (target) addCutThroughCells(start, pointAt(target.coordinate), vertical);
      setDrawing(null);
      setDrawingTarget(null);
    };
    const cancel = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", cancel);
      setDrawing(null);
      setDrawingTarget(null);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", cancel);
  };
  const dividerHit = (svg: SVGSVGElement, clientX: number, clientY: number, single = false) => {
    const pointer = svgPoint(svg, clientX, clientY), rect = svg.getBoundingClientRect();
    const px = pointer[0] * rect.width, py = pointer[1] * rect.height;
    if (!single) {
      let intersection: { ids: string[]; point: BentoPoint; distance: number } | null = null;
      for (let i = 0; i < spec.dividers.length; i++) for (let j = i + 1; j < spec.dividers.length; j++) {
        const first = spec.dividers[i], second = spec.dividers[j];
        const horizontal = isHorizontal(first) ? first : isHorizontal(second) ? second : null;
        const vertical = isHorizontal(first) ? second : isHorizontal(second) ? first : null;
        if (!horizontal || !vertical) continue;
        const point: BentoPoint = [vertical.a[0], horizontal.a[1]];
        const onHorizontal = point[0] >= Math.min(horizontal.a[0], horizontal.b[0]) - 1e-4 && point[0] <= Math.max(horizontal.a[0], horizontal.b[0]) + 1e-4;
        const onVertical = point[1] >= Math.min(vertical.a[1], vertical.b[1]) - 1e-4 && point[1] <= Math.max(vertical.a[1], vertical.b[1]) + 1e-4;
        if (!onHorizontal || !onVertical) continue;
        const distance = Math.hypot(px - point[0] * rect.width, py - point[1] * rect.height);
        if (distance <= 9 && (!intersection || distance < intersection.distance)) intersection = { ids: [horizontal.id, vertical.id], point, distance };
      }
      if (intersection) return { ids: intersection.ids, part: "intersection" as const, point: intersection.point, radius: 8 * item.w / Math.max(1, rect.width) };
    }
    let best: { id: string; part: "line" | "a" | "b"; distance: number } | null = null;
    for (const divider of spec.dividers) {
      const horizontal = isHorizontal(divider);
      const ax = divider.a[0] * rect.width, ay = divider.a[1] * rect.height;
      const bx = divider.b[0] * rect.width, by = divider.b[1] * rect.height;
      const endpointA = Math.hypot(px - ax, py - ay), endpointB = Math.hypot(px - bx, py - by);
      const lineDistance = horizontal ? Math.abs(py - ay) : Math.abs(px - ax);
      const along = horizontal ? px >= Math.min(ax, bx) && px <= Math.max(ax, bx) : py >= Math.min(ay, by) && py <= Math.max(ay, by);
      const candidate = endpointA <= 12 ? { id: divider.id, part: "a" as const, distance: endpointA }
        : endpointB <= 12 ? { id: divider.id, part: "b" as const, distance: endpointB }
          : along && lineDistance <= 10 ? { id: divider.id, part: "line" as const, distance: lineDistance } : null;
      if (candidate && (!best || candidate.distance < best.distance)) best = candidate;
    }
    return best ? { ids: [best.id], part: best.part, radius: 8 * item.w / Math.max(1, rect.width) } : null;
  };
  const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!editing || drawing) return;
    const next = dividerHit(event.currentTarget, event.clientX, event.clientY);
    setHover((current) => current?.ids.join() === next?.ids.join() && current?.part === next?.part ? current : next);
  };
  const pointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!editing) return;
    if (event.button === 2) { beginDividerDraw(event); return; }
    if (event.button === 0) {
      const hit = dividerHit(event.currentTarget, event.clientX, event.clientY, event.altKey);
      if (hit) startDividerMove(event, hit.ids);
      else setSelectedDividerIds([]);
    }
  };
  return (
    <svg tabIndex={editing ? 0 : undefined} aria-keyshortcuts="Delete Backspace" viewBox={`0 0 ${item.w} ${item.h}`} preserveAspectRatio="none" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", overflow: "visible", pointerEvents: editing ? "auto" : "none", cursor: hover ? "move" : drawing ? "crosshair" : undefined, touchAction: "none" }}
      aria-label="Bento grid" onPointerDown={pointerDown} onPointerMove={handlePointerMove} onPointerLeave={() => setHover(null)}
      onContextMenu={(event) => { if (editing) { event.preventDefault(); event.stopPropagation(); } }}>
      <defs>
        {clipCells && <clipPath id={clipId}><path d={frameD} /></clipPath>}
        {regions.map((region, index) => (
          <clipPath key={region.id} id={`${clipId}-region-${index}`} clipPathUnits="userSpaceOnUse">
            <path d={`${region.outlinePoints.map(([x, y], pointIndex) => `${pointIndex ? "L" : "M"}${x * item.w - region.x} ${y * item.h - region.y}`).join("")}Z`} />
          </clipPath>
        ))}
      </defs>
      <g clipPath={clipCells ? `url(#${clipId})` : undefined}>
        {regions.map((region, index) => <g key={region.id} clipPath={`url(#${clipId}-region-${index})`} onPointerDown={(event) => {
          if (event.button === 2) { beginDividerDraw(event, region.id); return; }
          if (editing) {
            const svg = event.currentTarget.ownerSVGElement;
            const hit = svg && dividerHit(svg, event.clientX, event.clientY, event.altKey);
            if (hit) { startDividerMove(event, hit.ids); return; }
            setSelectedDividerIds([]);
            useStore.getState().setUI({ bentoRegion: region.id });
          }
        }} transform={`translate(${region.x} ${region.y})`}>
          <path d={region.d} fill={region.hollow ? "transparent" : region.fill} fillRule={region.evenodd ? "evenodd" : "nonzero"}
            stroke={spec.style !== "technical" && region.hollow && drawingStrokes == null ? spec.lineColor : "none"} strokeOpacity={lineOpacity}
            strokeWidth={spec.lineWidth} strokeLinejoin="round" strokeLinecap="round" />
          {spec.style === "technical" && drawingStrokes == null && region.pencilStrokes.map((stroke, i) =>
            <path key={i} d={stroke.d} fill={spec.lineColor} opacity={lineOpacity} />)}
        </g>)}
      </g>
      {spec.style === "technical" && drawingStrokes == null && <g pointerEvents="none">
        {bentoPencilStrokes(spec, item.w, item.h).map((stroke) => <path key={stroke.id} d={stroke.d}
          fill={spec.lineColor} opacity={lineOpacity} />)}
      </g>}
      {spec.style !== "technical" && drawingStrokes == null && <g fill="none" stroke={spec.lineColor} strokeOpacity={lineOpacity} strokeWidth={spec.lineWidth} pointerEvents="none" strokeLinejoin="round" strokeLinecap="round">
        <path d={shapeD({ type: "rect", round: spec.style === "rounded" ? spec.roundness : 0 }, item.w, item.h, local).d} />
        {spec.dividers.map((divider) => <path key={divider.id} d={`M${divider.a[0] * item.w} ${divider.a[1] * item.h}L${divider.b[0] * item.w} ${divider.b[1] * item.h}`} />)}
      </g>}
      {drawingStrokes && <g fill="none" stroke={spec.lineColor} strokeOpacity={lineOpacity} strokeWidth={spec.lineWidth} pointerEvents="none" strokeLinejoin="round" strokeLinecap="round">
        {drawingStrokes.map((d, index) => d && <path key={index} d={d} />)}
      </g>}
      {editing && <g fill="none" stroke="transparent" strokeWidth={16} pointerEvents="stroke" vectorEffect="non-scaling-stroke">
        {spec.dividers.map((divider) => <path key={divider.id} d={`M${divider.a[0] * item.w} ${divider.a[1] * item.h}L${divider.b[0] * item.w} ${divider.b[1] * item.h}`}
          onPointerDown={(event) => beginDividerDrawFromLine(event, divider.id)} />)}
      </g>}
      {editing && <g fill="none" pointerEvents="none">
        {spec.dividers.map((divider) => {
          const a: BentoPoint = [divider.a[0] * item.w, divider.a[1] * item.h], b: BentoPoint = [divider.b[0] * item.w, divider.b[1] * item.h];
          const hovered = hover?.ids.includes(divider.id) ?? false;
          const active = hovered || selectedDividerIds.includes(divider.id) || drawingTarget?.dividerId === divider.id;
          return <g key={divider.id}>
            {active && <path d={`M${a[0]} ${a[1]}L${b[0]} ${b[1]}`} stroke="#2864ff" strokeWidth={Math.max(2, spec.lineWidth)} />}
            {hovered && hover?.ids.length === 1 && hover.part === "a" && <circle cx={a[0]} cy={a[1]} r={hover.radius} fill="#fff" stroke="#2864ff" strokeWidth={2} />}
            {hovered && hover?.ids.length === 1 && hover.part === "b" && <circle cx={b[0]} cy={b[1]} r={hover.radius} fill="#fff" stroke="#2864ff" strokeWidth={2} />}
          </g>;
        })}
        {drawingTarget?.edge === "top" && <path d={`M0 0H${item.w}`} stroke="#2864ff" strokeWidth={Math.max(2, spec.lineWidth)} />}
        {drawingTarget?.edge === "right" && <path d={`M${item.w} 0V${item.h}`} stroke="#2864ff" strokeWidth={Math.max(2, spec.lineWidth)} />}
        {drawingTarget?.edge === "bottom" && <path d={`M0 ${item.h}H${item.w}`} stroke="#2864ff" strokeWidth={Math.max(2, spec.lineWidth)} />}
        {drawingTarget?.edge === "left" && <path d={`M0 0V${item.h}`} stroke="#2864ff" strokeWidth={Math.max(2, spec.lineWidth)} />}
      </g>}
      {drawing && spec.style === "technical"
        ? <g pointerEvents="none">{previewPencil.map((stroke) => <path key={stroke.id} d={stroke.d} fill={spec.lineColor} opacity={lineOpacity || 1} />)}</g>
        : drawing && <path d={`M${drawing.a[0] * item.w} ${drawing.a[1] * item.h}L${drawing.b[0] * item.w} ${drawing.b[1] * item.h}`}
          fill="none" stroke={spec.lineColor} strokeOpacity={lineOpacity || 1} strokeWidth={spec.lineWidth} strokeLinecap="round" pointerEvents="none" />}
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
