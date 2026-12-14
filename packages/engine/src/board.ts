import type { Background, Item, ItemState, Project, Seconds } from "./types";

/*
 * Canvases and transitions. Each part of the canvas row is its own canvas: it has a place on the
 * board (an endless flat plane) and, from the second one on, a transition into it from the one before.
 * A transition is centred on the join: the outgoing canvas holds its last frame for the second half,
 * the incoming one holds its first frame for the first half.
 */
export type TransKind = "fade" | "slide" | "push" | "zoom" | "wipe" | "blur" | "board" | "magic";
export type TransDir = "l" | "r" | "u" | "d";
export interface CanvasTrans { kind: TransKind; dur: Seconds; dir?: TransDir }

export const TRANSITIONS: { kind: TransKind; label: string; dir?: boolean }[] = [
  { kind: "fade", label: "Fade" },
  { kind: "slide", label: "Slide", dir: true },
  { kind: "push", label: "Push", dir: true },
  { kind: "zoom", label: "Zoom" },
  { kind: "wipe", label: "Wipe", dir: true },
  { kind: "blur", label: "Blur" },
  { kind: "board", label: "Board move" },
  { kind: "magic", label: "Magic move" },
];

/** The canvases in time order (a project with no parts is one canvas). */
export function canvases(p: Project): Background[] {
  const bgs = p.backgrounds?.length ? [...p.backgrounds] : [{ id: "", name: "Canvas", start: 0, end: p.duration, kind: "solid" as const, colors: [p.background], angle: 0, speed: 0 }];
  return bgs.sort((a, b) => a.start - b.start);
}
/** Items are scoped to their canvas interval, with Extend inheriting its source chain. */
export function itemsForCanvas(p: Project, c: Background): Item[] {
  const intervals = [c];
  const seen = new Set([c.id]);
  let sourceId = c.boardType === "extend" ? c.boardSource : undefined;
  while (sourceId && !seen.has(sourceId)) {
    seen.add(sourceId);
    const source = p.backgrounds?.find((bg) => bg.id === sourceId);
    if (!source) break;
    intervals.push(source);
    sourceId = source.boardType === "extend" ? source.boardSource : undefined;
  }
  return p.items.filter((item) => intervals.some((bg) => item.start >= bg.start - 1e-4 && item.start < bg.end - 1e-4));
}
const GAP = 0.18;
export function boardCameraSource(p: Project, c: Background): Background {
  const seen = new Set([c.id]);
  let current = c;
  while (current.boardType === "extend" && current.boardSource) {
    const source = p.backgrounds?.find((bg) => bg.id === current.boardSource);
    if (!source || seen.has(source.id)) break;
    seen.add(source.id);
    current = source;
  }
  return current;
}
export function sharesCamera(p: Project, a: Background, b: Background): boolean {
  return boardCameraSource(p, a).id === boardCameraSource(p, b).id;
}
/** Where a canvas sits on the board (top-left, in video pixels). */
export function boardPos(p: Project, c: Background): { x: number; y: number } {
  const source = boardCameraSource(p, c);
  if (source.board) return source.board;
  const i = canvases(p).findIndex((q) => q.id === source.id);
  return { x: Math.max(0, i) * p.width * (1 + GAP), y: 0 };
}
export const boardRotation = (p: Project, c: Background) => boardCameraSource(p, c).boardRotation ?? 0;
export const boardLocked = (p: Project, c: Background) => boardCameraSource(p, c).boardLocked ?? false;
export function boardCenter(p: Project, c: Background, pos = boardPos(p, c)) {
  return { x: pos.x + p.width / 2, y: pos.y + p.height / 2 };
}
/** The axis-aligned bounds of a canvas rotated around its centre. */
export function boardBounds(p: Project, c: Background, pos = boardPos(p, c)) {
  const a = (boardRotation(p, c) * Math.PI) / 180;
  const w = (Math.abs(Math.cos(a)) * p.width + Math.abs(Math.sin(a)) * p.height) / 2;
  const h = (Math.abs(Math.sin(a)) * p.width + Math.abs(Math.cos(a)) * p.height) / 2;
  const center = boardCenter(p, c, pos);
  return { left: center.x - w, right: center.x + w, top: center.y - h, bottom: center.y + h, center };
}
/** Move canvas-local coordinates (centres, in project pixels) into board coordinates. */
export function canvasToBoard(p: Project, c: Background, point: { x: number; y: number }) {
  const pos = boardPos(p, c), center = boardCenter(p, c, pos), a = (boardRotation(p, c) * Math.PI) / 180;
  const x = point.x - p.width / 2, y = point.y - p.height / 2;
  return { x: center.x + x * Math.cos(a) - y * Math.sin(a), y: center.y + x * Math.sin(a) + y * Math.cos(a) };
}
/** Move board coordinates back into a canvas's local coordinate space. */
export function boardToCanvas(p: Project, c: Background, point: { x: number; y: number }) {
  const center = boardCenter(p, c), a = (-boardRotation(p, c) * Math.PI) / 180;
  const x = point.x - center.x, y = point.y - center.y;
  return { x: x * Math.cos(a) - y * Math.sin(a) + p.width / 2, y: x * Math.sin(a) + y * Math.cos(a) + p.height / 2 };
}
/** Align rotated canvas edges or centers to another canvas within the supplied board-space tolerance. */
export function snapBoardPosition(p: Project, id: string, pos: { x: number; y: number }, tolerance: number) {
  const c = canvases(p).find((q) => q.id === id);
  if (!c) return pos;
  const own = boardBounds(p, c, pos);
  let dx = 0, dy = 0, bestX = tolerance, bestY = tolerance;
  for (const other of canvases(p)) {
    if (sharesCamera(p, c, other)) continue;
    const target = boardBounds(p, other);
    for (const a of [own.left, own.center.x, own.right]) for (const b of [target.left, target.center.x, target.right]) {
      const d = b - a;
      if (Math.abs(d) < Math.abs(bestX)) { bestX = d; dx = d; }
    }
    for (const a of [own.top, own.center.y, own.bottom]) for (const b of [target.top, target.center.y, target.bottom]) {
      const d = b - a;
      if (Math.abs(d) < Math.abs(bestY)) { bestY = d; dy = d; }
    }
  }
  return { x: Math.round(pos.x + dx), y: Math.round(pos.y + dy) };
}

export interface TransState {
  from: Background; to: Background; kind: TransKind; dir: TransDir;
  /** 0 → 1 through the transition (eased). */
  p: number;
  /** The times to draw each side at. */
  tA: Seconds; tB: Seconds;
}
const ease = (x: number) => x * x * (3 - 2 * x);
/** The transition playing at time t, if any. */
export function transitionAt(p: Project, t: Seconds): TransState | null {
  const cs = canvases(p);
  for (let i = 1; i < cs.length; i++) {
    const to = cs[i], tr = to.trans;
    if (!tr || tr.dur <= 0) continue;
    const j = to.start, h = tr.dur / 2;
    if (t < j - h || t >= j + h) continue;
    const from = cs[i - 1];
    return { from, to, kind: tr.kind, dir: tr.dir ?? "l", p: ease((t - (j - h)) / tr.dur), tA: Math.min(t, j - 1e-3), tB: Math.max(t, j) };
  }
  return null;
}

/** How one side of a transition is drawn: moved (in video pixels), scaled, rotated, faded, blurred, clipped. */
export interface Layer { x: number; y: number; scale: number; rotation: number; opacity: number; blur: number; clip?: [number, number, number, number] }
const L = (o: Partial<Layer> = {}): Layer => ({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, blur: 0, ...o });
/** Both sides of a transition at its progress. The incoming side (b) is drawn on top. */
export function transLayers(p: Project, s: TransState): { a: Layer; b: Layer } {
  const W = p.width, H = p.height, q = s.p;
  const v = { l: [-1, 0], r: [1, 0], u: [0, -1], d: [0, 1] }[s.dir]; // the way things move
  switch (s.kind) {
    case "fade": return { a: L(), b: L({ opacity: q }) };
    case "slide": return { a: L(), b: L({ x: -v[0] * W * (1 - q), y: -v[1] * H * (1 - q) }) };
    case "push": return { a: L({ x: v[0] * W * q, y: v[1] * H * q }), b: L({ x: -v[0] * W * (1 - q), y: -v[1] * H * (1 - q) }) };
    case "zoom": return { a: L({ scale: 1 + q * 0.6, opacity: 1 - q }), b: L({ scale: 0.6 + 0.4 * q, opacity: q }) };
    case "blur": return { a: L({ blur: q * 24 }), b: L({ blur: (1 - q) * 24, opacity: q }) };
    case "wipe": {
      // the incoming canvas is uncovered from one side
      const c: [number, number, number, number] = s.dir === "l" ? [1 - q, 0, 1, 1] : s.dir === "r" ? [0, 0, q, 1] : s.dir === "u" ? [0, 1 - q, 1, 1] : [0, 0, 1, q];
      return { a: L(), b: L({ clip: c }) };
    }
    case "magic": return { a: L(), b: L({ opacity: q }) }; // (drawn by magicFrame instead)
    case "board": {
      // Follow the editable board path while rotating the view toward the incoming canvas.
      const A = boardCenter(p, s.from), B = boardCenter(p, s.to);
      const control = s.to.boardPath ?? { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
      const u = 1 - q;
      const cameraX = u * u * A.x + 2 * u * q * control.x + q * q * B.x;
      const cameraY = u * u * A.y + 2 * u * q * control.y + q * q * B.y;
      const fromRotation = boardRotation(p, s.from), toRotation = boardRotation(p, s.to);
      const delta = ((toRotation - fromRotation + 540) % 360) - 180;
      const cameraRotation = fromRotation + delta * q;
      const angle = (cameraRotation * Math.PI) / 180;
      const viewPoint = (point: { x: number; y: number }) => {
        const x = point.x - cameraX, y = point.y - cameraY;
        return { x: x * Math.cos(angle) + y * Math.sin(angle), y: -x * Math.sin(angle) + y * Math.cos(angle) };
      };
      const a = viewPoint(A), b = viewPoint(B);
      return {
        a: L({ ...a, rotation: fromRotation - cameraRotation }),
        b: L({ ...b, rotation: toRotation - cameraRotation }),
      };
    }
  }
}

/** Add a new canvas right after the last one (the video gets longer). */
export function addCanvas(p: Project, id: string, len = 3): Background {
  if (!p.backgrounds?.length) p.backgrounds = [{ id: id + "a", name: "Canvas 1", start: 0, end: p.duration, kind: "solid", colors: [p.background], angle: 0, speed: 0 }];
  const last = canvases(p).at(-1)!;
  const pos = boardPos(p, last);
  const c: Background = { id, name: `Canvas ${p.backgrounds.length + 1}`, start: last.end, end: last.end + len, kind: last.kind, colors: [...last.colors], angle: last.angle, speed: last.speed, board: { x: pos.x + p.width * (1 + GAP), y: pos.y }, boardType: "detached", trans: { kind: "fade", dur: 0.6 } };
  p.backgrounds.push(c);
  if (p.autoLength === false) p.duration = Math.max(p.duration, c.end);
  return c;
}

/* ---------------- adding, copying and removing canvases (the timeline makes room or closes up) ---------------- */
const at = (a: number, b: number) => a >= b - 1e-4;
/** Move everything that starts at or after time T by d seconds (d < 0 closes a gap). */
export function rippleShift(p: Project, T: Seconds, d: number) {
  for (const i of p.items) if (at(i.start, T)) { i.start += d; i.end += d; }
  for (const b of p.backgrounds ?? []) if (at(b.start, T)) { b.start += d; b.end += d; }
  for (const f of p.effects) { if (at(f.start, T)) { f.start += d; f.end += d; } f.keys?.forEach((k) => { if (at(k.t, T)) k.t += d; }); }
  for (const f of p.canvasFx ?? []) f.keys?.forEach((k) => { if (at(k.t, T)) k.t += d; });
  if (p.canvasKeys) p.canvasKeys = p.canvasKeys.map((k) => (at(k, T) ? k + d : k));
  for (const m of p.markers ?? []) if (at(m.t, T)) m.t += d;
  if (p.autoLength === false) p.duration = Math.max(0.1, p.duration + d);
}
/** Make sure the canvas row has real parts (a project starts as one implicit canvas). */
function ensureParts(p: Project, id: string) {
  if (!p.backgrounds?.length) p.backgrounds = [{ id, name: "Canvas 1", start: 0, end: p.duration, kind: "solid", colors: [p.background], angle: 0, speed: 0 }];
}
/** A new empty canvas right after another one (later canvases move along to make room). */
export function insertCanvasAfter(p: Project, afterId: string, id: string, len = 3, pos?: { x: number; y: number }): Background | null {
  ensureParts(p, afterId || id + "a");
  const src = canvases(p).find((c) => c.id === afterId) ?? canvases(p).at(-1)!;
  const T = src.end, sp = boardPos(p, src), next = canvases(p).find((c) => c.start >= T);
  rippleShift(p, T, len);
  if (next) next.boardPath = undefined;
  const c: Background = { ...JSON.parse(JSON.stringify(src)), id, name: `Canvas ${p.backgrounds!.length + 1}`, start: T, end: T + len, board: pos ?? { x: sp.x + p.width * (1 + GAP), y: sp.y }, boardRotation: boardRotation(p, src), boardType: "detached", boardSource: undefined, boardLocked: false, boardPath: undefined, trans: { kind: "fade", dur: 0.6 } };
  p.backgrounds!.push(c);
  return c;
}
/** Add a timeline extension that keeps the source camera position and reuses its active items. */
export function extendCanvas(p: Project, srcId: string, id: string, len: number): Background | null {
  if (!p.backgrounds?.length) ensureParts(p, id + "a");
  const src = canvases(p).find((c) => c.id === srcId) ?? (!srcId ? canvases(p)[0] : undefined);
  if (!src) return null;
  const c = insertCanvasAfter(p, src.id, id, len);
  if (!c) return null;
  c.boardType = "extend";
  c.boardSource = src.id;
  c.board = { ...boardPos(p, src) };
  c.boardRotation = boardRotation(p, src);
  delete c.trans;
  return c;
}
/** A copy of a canvas with everything on it, placed right after it in time and beside it on the board. */
export function duplicateCanvas(p: Project, srcId: string, id: string, newItemId: () => string): Background | null {
  ensureParts(p, srcId || id + "a");
  const src = canvases(p).find((c) => c.id === srcId) ?? canvases(p)[0];
  const len = src.end - src.start, T = src.end, sp = boardPos(p, src), next = canvases(p).find((c) => c.start >= T);
  const inside = p.items.filter((i) => i.start >= src.start - 1e-4 && i.start < src.end - 1e-4);
  const looks = p.effects.filter((f) => f.start >= src.start - 1e-4 && f.start < src.end - 1e-4);
  rippleShift(p, T, len);
  const ids = new Map<string, string>();
  for (const i of inside) ids.set(i.id, newItemId());
  for (const i of inside) {
    const c = JSON.parse(JSON.stringify(i));
    c.id = ids.get(i.id); c.start = i.start + len; c.end = Math.min(i.end, src.end) + len;
    if (c.follow) c.follow.motionId = ids.get(c.follow.motionId) ?? c.follow.motionId;
    if (c.mask) c.mask.by = ids.get(c.mask.by) ?? c.mask.by;
    if (c.onPath) c.onPath = ids.get(c.onPath) ?? c.onPath;
    p.items.push(c);
  }
  for (const f of looks) p.effects.push({ ...JSON.parse(JSON.stringify(f)), id: f.id + "c" + Math.random().toString(36).slice(2, 6), start: f.start + len, end: Math.min(f.end, src.end) + len, keys: undefined });
  const c: Background = { ...JSON.parse(JSON.stringify(src)), id, name: `${src.name || "Canvas"} copy`, start: T, end: T + len, board: { x: sp.x + p.width * (1 + GAP), y: sp.y }, boardRotation: boardRotation(p, src), boardType: "detached", boardSource: undefined, boardLocked: false, boardPath: undefined, trans: src.trans ?? { kind: "fade", dur: 0.6 } };
  if (next) next.boardPath = undefined;
  p.backgrounds!.push(c);
  return c;
}
/** Remove a canvas and everything that starts on it; later canvases move up to close the gap. */
export function deleteCanvas(p: Project, id: string): boolean {
  const cs = canvases(p);
  const c = cs.find((q) => q.id === id);
  if (!c || cs.length < 2) return false;
  const len = c.end - c.start, next = cs.find((q) => q.start >= c.end);
  const gone = new Set(p.items.filter((i) => i.start >= c.start - 1e-4 && i.start < c.end - 1e-4).map((i) => i.id));
  p.items = p.items.filter((i) => !gone.has(i.id));
  for (const i of p.items) {
    if (i.follow && gone.has(i.follow.motionId)) delete i.follow;
    if (i.mask && gone.has(i.mask.by)) delete i.mask;
    if (i.onPath && gone.has(i.onPath)) delete i.onPath;
  }
  p.effects = p.effects.filter((f) => !(f.start >= c.start - 1e-4 && f.start < c.end - 1e-4));
  p.backgrounds = p.backgrounds!.filter((b) => b.id !== id);
  rippleShift(p, c.end, -len);
  if (next) next.boardPath = undefined;
  const first = canvases(p)[0]; if (first) delete first.trans;
  return true;
}

/* ---------------- magic move ---------------- */
const lerp = (a: number, b: number, p: number) => a + (b - a) * p;
function mixHex(a: string, b: string, p: number): string | null {
  const A = /^#([0-9a-f]{6})$/i.exec(a), B = /^#([0-9a-f]{6})$/i.exec(b);
  if (!A || !B) return null;
  const x = parseInt(A[1], 16), y = parseInt(B[1], 16);
  const ch = (s: number) => Math.round(lerp((x >> s) & 255, (y >> s) & 255, p));
  return "#" + [16, 8, 0].map((s) => ch(s).toString(16).padStart(2, "0")).join("");
}
/**
 * One frame of a "Magic move" transition: items with the same name on both canvases glide, resize and
 * change colour from where they are at the end of the first canvas to where they are at the start of
 * the next; the rest fade out or in. Returns a stand-in project that draws exactly that frame.
 */
export function magicFrame(p: Project, s: TransState, t: Seconds, state: (p: Project, it: Item, t: Seconds) => ItemState): Project {
  const vis = (tt: Seconds) => p.items.filter((i) => i.kind !== "audio" && i.kind !== "motion" && i.kind !== "camera" && tt >= i.start && tt < i.end);
  const A = vis(s.tA), B = vis(s.tB);
  const row = p.tracks.find((tr) => tr.kind !== "group" && !tr.parent)?.id ?? p.tracks[0]?.id ?? "V1";
  const used = new Set<string>(), out: Item[] = [];
  const flat = (it: Item, st: ItemState, extra: Partial<Item>): Item => ({
    ...it, ...extra, trackId: row, start: t - 1, end: t + 1, keys: {}, anim: undefined, follow: undefined, parentLink: undefined, links: undefined,
    layerKeys: undefined, lookKeys: it.lookKeys, mask: undefined,
    base: { x: st.x, y: st.y, z: st.z, rx: st.rx, ry: st.ry, rz: st.rz, scale: st.scale, opacity: st.opacity },
  });
  const q = s.p;
  for (const b of B) {
    const a = A.find((x) => x.name === b.name && !used.has(x.id));
    const sb = state(p, b, s.tB);
    if (!a) { out.push(flat(b, { ...sb, opacity: sb.opacity * q }, { id: b.id + "~in" })); continue; }
    used.add(a.id);
    const sa = state(p, a, s.tA), src = q < 0.5 ? a : b;
    const mixed: ItemState = { ...sb, x: lerp(sa.x, sb.x, q), y: lerp(sa.y, sb.y, q), z: lerp(sa.z, sb.z, q), rx: lerp(sa.rx, sb.rx, q), ry: lerp(sa.ry, sb.ry, q), rz: lerp(sa.rz, sb.rz, q), scale: lerp(sa.scale, sb.scale, q), opacity: lerp(sa.opacity, sb.opacity, q), visible: true };
    out.push(flat(src, mixed, {
      id: b.id + "~mm", w: lerp(a.w, b.w, q), h: lerp(a.h, b.h, q),
      fill: mixHex(a.fill, b.fill, q) ?? src.fill, color: a.color && b.color ? mixHex(a.color, b.color, q) ?? src.color : src.color,
      fontSize: a.fontSize && b.fontSize ? lerp(a.fontSize, b.fontSize, q) : src.fontSize,
    }));
  }
  for (const a of A) if (!used.has(a.id)) { const sa = state(p, a, s.tA); out.unshift(flat(a, { ...sa, opacity: sa.opacity * (1 - q) }, { id: a.id + "~out" })); }
  out.forEach((it, i) => { it.layer = i; });
  return { ...p, items: out };
}
