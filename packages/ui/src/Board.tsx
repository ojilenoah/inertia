import { useEffect, useRef, useState } from "react";
import type { Background, Project } from "@moshion/engine";
import { activeBackground, boardBounds, boardCameraSource, boardCenter, boardLocked, boardPos, boardRotation, canvases, deleteCanvas, duplicateCanvas, extendCanvas, fmtClock, insertCanvasAfter, itemsForCanvas, snapBoardPosition, uid } from "@moshion/engine";
import { askConfirm } from "./Confirm";
import { useStore } from "./store";
import { prepare, renderFrame, type RenderSession } from "./render";
import { Icon } from "./Icon";

/*
 * Board mode: the preview becomes an endless flat plane. The canvas under the playhead is live and
 * editable (items off its edges show faded around it); the other canvases show their first frame.
 * Still frames of canvases come from the export renderer, made in the background after edits.
 */

/* ---------------- still frames ---------------- */
const SNAP_W = 540;
let session: { key: string; rs: RenderSession } | null = null;
let queue: Promise<unknown> = Promise.resolve();
const cache = new Map<string, string>();
const keyOf = (p: Project) => `${p.width}x${p.height}|${p.items.map((i) => i.src ?? "").join(",")}`;

async function still(project: Project, t: number, includeBackground = true, includeItems = true): Promise<string> {
  const w = Math.min(SNAP_W, project.width), h = Math.round((w * project.height) / project.width);
  const k = keyOf(project);
  if (!session || session.key !== k) session = { key: k, rs: await prepare(project, w, h) };
  const out = document.createElement("canvas"); out.width = w; out.height = h;
  const canvas = activeBackground(project, t);
  await renderFrame(out, canvas ? { ...project, items: itemsForCanvas(project, canvas) } : project, t, session.rs, false, includeBackground, includeItems, false);
  return includeBackground ? out.toDataURL("image/jpeg", 0.85) : out.toDataURL("image/png");
}

/** What a still at time t depends on. Unchanged items keep their identity, so editing one canvas doesn't redraw the others. */
const objIds = new WeakMap<object, number>();
let objCount = 0;
const oid = (o: object | undefined) => { if (!o) return 0; let v = objIds.get(o); if (v == null) { v = ++objCount; objIds.set(o, v); } return v; };
function stillKey(p: Project, t: number, includeBackground: boolean, includeItems: boolean): string {
  const bg = activeBackground(p, t);
  const its = (bg ? itemsForCanvas(p, bg) : p.items).filter((i) => i.start <= t + 1e-3 && i.end > t - 1e-3).map((i) => oid(i)).join(".");
  const bgk = bg ? JSON.stringify({ ...bg, board: undefined, trans: undefined }) : p.background;
  return `${includeBackground ? "bg" : ""}${includeItems ? "items" : ""}|${p.width}x${p.height}|${t}|${its}|${bgk}|${oid(p.effects)}|${oid(p.canvasFx)}`;
}
const lastGood = new Map<string, string>();

/** Still frames of the project at the given times, made a moment after something on them changes. */
export function useStills(project: Project, times: number[], includeBackground = true, includeItems = true): Map<number, string> {
  const [, bump] = useState(0);
  const want = times.map((t) => Math.round(t * 1000) / 1000);
  const keys = want.map((t) => stillKey(project, t, includeBackground, includeItems));
  const sig = keys.join("~");
  useEffect(() => {
    if (!want.length || keys.every((k) => cache.has(k))) return;
    let dead = false;
    const id = setTimeout(() => {
      queue = queue.then(async () => {
        for (let i = 0; i < want.length; i++) {
          if (dead) return;
          if (cache.has(keys[i])) continue;
          try {
            cache.set(keys[i], await still(useStore.getState().project, want[i], includeBackground, includeItems));
            if (cache.size > 80) cache.delete(cache.keys().next().value!);
            bump((n) => n + 1);
          } catch { /* skip this one */ }
        }
      });
    }, 350);
    return () => { dead = true; clearTimeout(id); };
  }, [sig]);
  const out = new Map<number, string>();
  want.forEach((t, i) => {
    const url = cache.get(keys[i]);
    if (url) lastGood.set(keys[i], url);
    const show = url ?? lastGood.get(keys[i]);
    if (show) out.set(t, show);
  });
  return out;
}

/* ---------------- the board ---------------- */
export interface Cam { x: number; y: number; z: number; rotation: number }

export function boardPointAt(cam: Cam, point: { x: number; y: number }, size: { w: number; h: number }) {
  const a = (cam.rotation * Math.PI) / 180, dx = point.x - cam.x, dy = point.y - cam.y;
  return {
    x: size.w / 2 + cam.z * (dx * Math.cos(a) - dy * Math.sin(a)),
    y: size.h / 2 + cam.z * (dx * Math.sin(a) + dy * Math.cos(a)),
  };
}
export function viewportPointAt(cam: Cam, point: { x: number; y: number }, size: { w: number; h: number }) {
  const a = (-cam.rotation * Math.PI) / 180;
  const dx = (point.x - size.w / 2) / cam.z, dy = (point.y - size.h / 2) / cam.z;
  return { x: cam.x + dx * Math.cos(a) - dy * Math.sin(a), y: cam.y + dx * Math.sin(a) + dy * Math.cos(a) };
}
export function viewportDeltaAt(cam: Cam, dx: number, dy: number) {
  const a = (-cam.rotation * Math.PI) / 180;
  return { x: (dx * Math.cos(a) - dy * Math.sin(a)) / cam.z, y: (dx * Math.sin(a) + dy * Math.cos(a)) / cam.z };
}

/** A camera that shows every canvas. */
export function fitCam(p: Project, w: number, h: number): Cam {
  const cs = canvases(p).map((c) => boardBounds(p, c));
  const x0 = Math.min(...cs.map((c) => c.left)), y0 = Math.min(...cs.map((c) => c.top));
  const x1 = Math.max(...cs.map((c) => c.right)), y1 = Math.max(...cs.map((c) => c.bottom));
  const z = Math.min(1, Math.min((w - 80) / (x1 - x0), (h - 90) / (y1 - y0)));
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 + 10 / z, z: Math.max(0.02, z), rotation: 0 };
}
export function alignCam(p: Project, c: Background, w: number, h: number): Cam {
  const z = Math.max(0.02, Math.min(1, (w - 60) / p.width, (h - 80) / p.height));
  const center = boardCenter(p, c);
  return { x: center.x, y: center.y, z, rotation: -boardRotation(p, c) };
}

type Menu = { x: number; y: number; canvasId?: string; bx: number; by: number };

/** Everything on the board except the live canvas: the plane, the other canvases, their names, and the board menu. */
export function BoardPlane({ project, cam, setCam, size, live }: { project: Project; cam: Cam; setCam: (c: Cam) => void; size: { w: number; h: number }; live: Background }) {
  const { edit, checkpoint, setT, toast, setUI } = useStore.getState();
  const ui = useStore((s) => s.ui);
  const mode = ui.boardMode ?? "canvas";
  const [showPath, setShowPath] = useState(true);
  const rotationAngle = useRef<HTMLDivElement>(null);
  const selectedId = ui.boardSelected || live.id;
  const cs = canvases(project);
  const stills = useStills(project, cs.filter((c) => c.id !== live.id).map((c) => c.start));
  const [menu, setMenu] = useState<Menu | null>(null);
  const screen = (x: number, y: number) => boardPointAt(cam, { x, y }, size);
  const frameScreen = (c: Background) => {
    const center = boardCenter(project, c), point = screen(center.x, center.y);
    return { x: point.x - W / 2, y: point.y - H / 2 };
  };
  const rotationFor = (c: Background, override?: { cameraId: string; degrees: number }) => {
    const root = boardCameraSource(project, c);
    return override && root.id === override.cameraId ? override.degrees : boardRotation(project, c);
  };
  const pointOnCanvas = (c: Background, x: number, y: number, override?: { cameraId: string; degrees: number }) => {
    const center = boardCenter(project, c), a = (rotationFor(c, override) * Math.PI) / 180;
    const dx = x - project.width / 2, dy = y - project.height / 2;
    return { x: center.x + dx * Math.cos(a) - dy * Math.sin(a), y: center.y + dx * Math.sin(a) + dy * Math.cos(a) };
  };
  const W = project.width * cam.z, H = project.height * cam.z;
  const transitionCornerPath = (from: Background, to: Background, index: number, override?: { cameraId: string; degrees: number }) => {
    const a = boardCenter(project, from), b = boardCenter(project, to);
    const control = to.boardPath ?? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const fromRotation = rotationFor(from, override), toRotation = rotationFor(to, override);
    const delta = ((toRotation - fromRotation + 540) % 360) - 180;
    const corner = [[0, 0], [project.width, 0], [project.width, project.height], [0, project.height]][index];
    const dx = corner[0] - project.width / 2, dy = corner[1] - project.height / 2;
    const commands: string[] = [];
    for (let step = 0; step <= 16; step++) {
      const q = step / 16, u = 1 - q;
      const cx = u * u * a.x + 2 * u * q * control.x + q * q * b.x;
      const cy = u * u * a.y + 2 * u * q * control.y + q * q * b.y;
      const angle = ((fromRotation + delta * q) * Math.PI) / 180;
      const point = { x: cx + dx * Math.cos(angle) - dy * Math.sin(angle), y: cy + dx * Math.sin(angle) + dy * Math.cos(angle) };
      const at = screen(point.x, point.y);
      commands.push(`${step === 0 ? "M" : "L"} ${at.x} ${at.y}`);
    }
    return commands.join(" ");
  };
  const toBoard = (e: { clientX: number; clientY: number }, el: Element) => {
    const r = el.closest(".stagewrap")!.getBoundingClientRect();
    const point = viewportPointAt(cam, { x: e.clientX - r.left, y: e.clientY - r.top }, size);
    return { bx: point.x, by: point.y };
  };
  const openMenu = (e: React.MouseEvent, canvasId?: string) => { e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY, canvasId, ...toBoard(e, e.currentTarget) }); };

  const entryFor = (p: Project, c: Background) => {
    if (!p.backgrounds?.length) p.backgrounds = [{ ...c, id: uid("bg"), board: boardPos(p, c) }];
    const found = p.backgrounds.find((b) => b.id === c.id) ?? (c.id ? undefined : p.backgrounds[0]);
    return found ? boardCameraSource(p, found) : undefined;
  };
  /** Canvas mode moves whole frames; content mode activates a canvas for item editing. */
  const grab = (e: React.PointerEvent, c: Background) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setUI({ boardSelected: c.id });
    if (mode === "content") { useStore.getState().select(null); setT(Math.min(c.start + 1e-3, c.end)); return; }
    if (boardLocked(project, c) || c.boardType === "extend") return;
    const x0 = e.clientX, y0 = e.clientY, p0 = boardPos(project, c);
    let moved = false;
    const mv = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      if (!moved) {
        moved = true; checkpoint();
        edit((p) => { if (!p.backgrounds?.length) entryFor(p, c); for (const q of p.backgrounds ?? []) q.board ??= boardPos(p, q); }, false);
      }
      edit((p) => {
        const q = entryFor(p, c);
        if (q) {
          const delta = viewportDeltaAt(cam, ev.clientX - x0, ev.clientY - y0);
          const pos = { x: Math.round(p0.x + delta.x), y: Math.round(p0.y + delta.y) };
          q.board = useStore.getState().ui.snap ? snapBoardPosition(p, q.id, pos, 8 / cam.z) : pos;
        }
      }, false);
    };
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  };

  const rotate = (e: React.PointerEvent, c: Background) => {
    if (e.button !== 0 || boardLocked(project, c) || c.boardType === "extend") return;
    e.preventDefault(); e.stopPropagation();
    const pos = boardPos(project, c), center = screen(pos.x + project.width / 2, pos.y + project.height / 2), cx = center.x, cy = center.y;
    const a0 = Math.atan2(e.clientY - cy, e.clientX - cx), r0 = boardRotation(project, c);
    setUI({ boardSelected: c.id });
    let started = false;
    let degrees = r0;
    const root = e.currentTarget.closest(".stagewrap");
    const cameraId = boardCameraSource(project, c).id;
    const angleOverride = () => ({ cameraId, degrees });
    const updatePath = () => {
      for (const group of root?.querySelectorAll<SVGGElement>(".bpath g[data-path-from][data-path-to]") ?? []) {
        const from = cs.find((canvas) => canvas.id === group.dataset.pathFrom);
        const to = cs.find((canvas) => canvas.id === group.dataset.pathTo);
        if (!from || !to) continue;
        group.querySelectorAll<SVGPathElement>(".bpath-edge").forEach((path, index) => {
          path.setAttribute("d", transitionCornerPath(from, to, index, angleOverride()));
        });
        const fromCenter = boardCenter(project, from), toCenter = boardCenter(project, to);
        const a = screen(fromCenter.x, fromCenter.y), b = screen(toCenter.x, toCenter.y);
        const control = to.boardPath ?? { x: (fromCenter.x + toCenter.x) / 2, y: (fromCenter.y + toCenter.y) / 2 };
        const q = screen(control.x, control.y);
        group.querySelector<SVGPathElement>(".bpath-center")?.setAttribute("d", `M ${a.x} ${a.y} Q ${q.x} ${q.y} ${b.x} ${b.y}`);
      }
    };
    const preview = () => {
      const transform = `rotate(${cam.rotation + degrees}deg)`;
      if (boardCameraSource(project, c).id === boardCameraSource(project, live).id) {
        const stage = root?.querySelector<HTMLElement>(".stage");
        if (stage) stage.style.transform = transform;
      }
      const escapedId = CSS.escape(cameraId);
      const canvas = root?.querySelector<HTMLElement>(`[data-board-canvas="${escapedId}"] .bcanvas`);
      if (canvas) canvas.style.transform = transform;
      const hit = root?.querySelector<HTMLElement>(".bselected-hit");
      if (hit && selectedId === c.id) hit.style.transform = transform;
      const handle = root?.querySelector<HTMLElement>(".brotate");
      if (handle) {
        const point = pointOnCanvas(c, project.width / 2, -16 / cam.z, angleOverride());
        const at = screen(point.x, point.y);
        handle.style.left = `${at.x - 6}px`;
        handle.style.top = `${at.y - 6}px`;
        handle.style.transform = `rotate(${cam.rotation + degrees}deg)`;
        handle.title = `Rotate canvas · ${degrees.toFixed(1)}°`;
        handle.setAttribute("aria-label", `Rotate selected canvas · ${degrees.toFixed(1)} degrees`);
      }
      if (rotationAngle.current) {
        rotationAngle.current.textContent = `${degrees.toFixed(1)}°`;
        rotationAngle.current.style.visibility = "visible";
      }
      updatePath();
    };
    const mv = (ev: PointerEvent) => {
      if (!started) { if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return; started = true; checkpoint(); }
      const a = Math.atan2(ev.clientY - cy, ev.clientX - cx);
      const da = Math.atan2(Math.sin(a - a0), Math.cos(a - a0));
      const raw = r0 + (da * 180) / Math.PI;
      degrees = useStore.getState().ui.snap ? Math.round(raw / 15) * 15 : Math.round(raw * 10) / 10;
      preview();
    };
    const up = () => {
      removeEventListener("pointermove", mv); removeEventListener("pointerup", up); removeEventListener("pointercancel", up);
      if (started) edit((p) => { const q = entryFor(p, c); if (q) q.boardRotation = degrees; }, false);
      if (rotationAngle.current) rotationAngle.current.style.visibility = "hidden";
    };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
  };

  const dragPath = (e: React.PointerEvent, c: Background) => {
    if (e.button !== 0 || mode !== "canvas") return;
    e.preventDefault(); e.stopPropagation();
    const el = e.currentTarget, x0 = e.clientX, y0 = e.clientY;
    let started = false;
    const mv = (ev: PointerEvent) => {
      if (!started) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
        started = true; checkpoint(); setUI({ boardSelected: c.id });
      }
      const point = toBoard(ev, el);
      edit((p) => { const q = entryFor(p, c); if (q) q.boardPath = { x: Math.round(point.bx), y: Math.round(point.by) }; }, false);
    };
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (mode !== "canvas" || !selectedId || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
      if ((e.target as HTMLElement).matches("input, textarea, select, [contenteditable=true]")) return;
      const c = cs.find((q) => q.id === selectedId);
      if (!c || boardLocked(project, c) || c.boardType === "extend") return;
      e.preventDefault(); e.stopPropagation(); checkpoint();
      const step = e.shiftKey ? 10 : 1, p0 = boardPos(project, c);
      const pos = { x: p0.x + (e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0), y: p0.y + (e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0) };
      edit((p) => { const q = entryFor(p, c); if (q) q.board = useStore.getState().ui.snap ? snapBoardPosition(p, q.id, pos, 8 / cam.z) : pos; }, false);
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [mode, selectedId, project, cam.z]);

  const go = (c: Background) => setT(Math.min(c.start + 1e-3, c.end));
  const actions = {
    add: (m: Menu) => {
      let c: Background | null = null;
      const after = m.canvasId ?? cs.at(-1)!.id;
      edit((p) => { c = insertCanvasAfter(p, after, uid("bg"), 3, m.canvasId ? undefined : { x: Math.round(m.bx - project.width / 2), y: Math.round(m.by - project.height / 2) }); });
      if (c) { go(c); toast(`${(c as Background).name} added`); }
    },
    dup: (id: string) => {
      let c: Background | null = null;
      edit((p) => { c = duplicateCanvas(p, id, uid("bg"), () => uid("item")); });
      if (c) { go(c); toast(`${(c as Background).name} added after it`); }
    },
    extend: (srcId: string) => {
      let c: Background | null = null;
      edit((p) => {
        const src = canvases(p).find((q) => q.id === srcId) ?? (!srcId ? canvases(p)[0] : undefined);
        if (!src) return;
        c = extendCanvas(p, src.id, uid("bg"), 3);
      });
      if (c) { go(c); toast(`${(c as Background).name} extends the same camera`); }
    },
    del: (e: React.MouseEvent, id: string) => {
      const c = cs.find((q) => q.id === id)!;
      const n = project.items.filter((i) => i.start >= c.start - 1e-4 && i.start < c.end - 1e-4).length;
      askConfirm(e, `Delete ${c.name || "this canvas"}${n ? ` and its ${n} item${n === 1 ? "" : "s"}` : ""}? Later canvases move up.`, () => { edit((p) => { deleteCanvas(p, id); }); toast("Canvas deleted · Ctrl+Z brings it back"); });
    },
    settings: (m: Menu, id: string) => setUI({ panel: { section: "scene", itemId: null, canvas: !id, bgId: id || undefined, x: m.x, y: m.y + 8 } }),
  };

  useEffect(() => {
    if (!menu) return;
    const off = (e: PointerEvent) => { if (!(e.target as Element).closest?.(".bmenu")) setMenu(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(null); };
    addEventListener("pointerdown", off, true); addEventListener("keydown", esc);
    return () => { removeEventListener("pointerdown", off, true); removeEventListener("keydown", esc); };
  }, [menu]);

  const dot = Math.max(8, 60 * cam.z);
  const mc = menu?.canvasId != null ? cs.find((c) => c.id === menu.canvasId) : undefined;
  const selected = cs.find((c) => c.id === selectedId) ?? live;
  const selectedRotation = boardRotation(project, selected);
  const selectedLocked = boardLocked(project, selected) || selected.boardType === "extend";
  const updatePosition = (canvas: Background, key: "x" | "y", value: number) => edit((p) => {
    const q = entryFor(p, canvas);
    if (!q) return;
    q.board = { ...boardPos(p, q), [key]: value };
  }, false);
  const menuCanvas = mc ?? selected;
  const menuCanvasPos = boardPos(project, menuCanvas);
  const menuCanvasLocked = boardLocked(project, menuCanvas) || menuCanvas.boardType === "extend";
  return (
    <>
    <div className="bplane" style={{ backgroundSize: `${dot}px ${dot}px`, backgroundPosition: (() => { const p = screen(0, 0); return `${p.x}px ${p.y}px`; })() }}
      onContextMenu={(e) => openMenu(e)}
      onPointerDown={(e) => {
        if (e.button !== 0 && e.button !== 1) return;
        if (e.target !== e.currentTarget) return;
        useStore.getState().select(null);
        const x0 = e.clientX, y0 = e.clientY, c0 = cam;
        let moved = false;
        const mv = (ev: PointerEvent) => { if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return; moved = true; const delta = viewportDeltaAt(c0, ev.clientX - x0, ev.clientY - y0); setCam({ ...c0, x: c0.x - delta.x, y: c0.y - delta.y }); };
        // dragging empty board pans it; the board menu opens on right-click (a long press on phones), not on a click or tap
        const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); };
        addEventListener("pointermove", mv); addEventListener("pointerup", up);
      }} />
    <div className="board-tools" onPointerDown={(e) => e.stopPropagation()}>
      <div className="seg sm" role="group" aria-label="Board editing mode">
        <button className={mode === "canvas" ? "on" : ""} onClick={() => setUI({ boardMode: "canvas" })}>Canvas</button>
        <button className={mode === "content" ? "on" : ""} onClick={() => { useStore.getState().select(null); setUI({ boardMode: "content", boardSelected: selected.id }); go(selected); }}>Content</button>
      </div>
      <button className={"chip bicon" + (ui.snap ? " on" : "")} title="Magnet snapping (N)" aria-label="Magnet snapping" aria-pressed={!!ui.snap} onClick={() => setUI({ snap: !ui.snap })}><Icon name="magnet" size={14} /></button>
      <button className={"chip bicon" + (showPath ? " on" : "")} title="Show or hide camera path" aria-label="Show or hide camera path" aria-pressed={showPath} onClick={() => setShowPath(!showPath)}><Icon name="curve" size={14} /></button>
    </div>
    <div ref={rotationAngle} className="brotation-angle" aria-hidden="true" />
    {/* the other canvases sit above the live one's faded surroundings, so they're never dimmed */}
    <div className="blayer">
      {showPath && cs.length > 1 && <>
        <svg className="bpath" aria-label="Camera path">
          {cs.slice(1).map((c, i) => {
            if (c.boardType === "extend") return null;
            const previous = cs[i], from = boardCenter(project, previous), to = boardCenter(project, c);
            const control = c.boardPath ?? { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
            const fromScreen = screen(from.x, from.y), toScreen = screen(to.x, to.y), controlScreen = screen(control.x, control.y);
            return <g key={c.id} data-path-from={previous.id} data-path-to={c.id}>
              {[0, 1, 2, 3].map((index) => <path key={index} className="bpath-edge" d={transitionCornerPath(previous, c, index)} />)}
              <path className="bpath-center" d={`M ${fromScreen.x} ${fromScreen.y} Q ${controlScreen.x} ${controlScreen.y} ${toScreen.x} ${toScreen.y}`} />
            </g>;
          })}
        </svg>
        {mode === "canvas" && cs.slice(1).map((c, i) => {
          if (c.boardType === "extend") return null;
          const from = boardCenter(project, cs[i]), to = boardCenter(project, c);
          const control = c.boardPath ?? { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
          const point = screen(control.x, control.y);
          return <button key={c.id} className="bpath-handle" style={{ left: point.x - 5, top: point.y - 5 }}
            title={`Drag to curve the camera path into ${c.name || `Canvas ${i + 2}`}`}
            aria-label={`Curve camera path into ${c.name || `Canvas ${i + 2}`}`}
            onPointerDown={(e) => dragPath(e, c)} />;
        })}
      </>}
      {cs.map((c, i) => {
        const isLive = c.id === live.id, isSelected = c.id === selectedId;
        const rotation = boardRotation(project, c) + cam.rotation;
        const frame = frameScreen(c);
        return (
          <div key={c.id || "c"} data-board-canvas={c.id}>
            <div className={"blabel" + (isLive ? " on" : "")} style={{ left: frame.x, top: frame.y - 19, maxWidth: Math.max(60, W), zIndex: isSelected ? 8 : undefined }}
              onPointerDown={(e) => grab(e, c)} onContextMenu={(e) => openMenu(e, c.id)}
              title={`${c.name || `Canvas ${i + 1}`} · ${c.boardType === "extend" ? `Extend from ${cs.find((q) => q.id === c.boardSource)?.name ?? "source"}` : "Detached"} · ${fmtClock(c.start)}–${fmtClock(c.end)}${i > 0 && c.trans ? ` · ${c.trans.kind === "board" ? "board move" : c.trans.kind} in` : ""} · ${mode === "canvas" ? "drag to move" : "click to edit"} · right-click for more`}>
              <span className="bnum">{i + 1}</span> <span className="btype">{c.boardType === "extend" ? "EXT" : "DET"}</span> {c.name || `Canvas ${i + 1}`}
            </div>
            {!isLive && (
              <div className="bcanvas" style={{ left: frame.x, top: frame.y, width: W, height: H, zIndex: isSelected ? 8 : i, transform: `rotate(${rotation}deg)`, background: stills.has(Math.round(c.start * 1000) / 1000) ? `center / cover no-repeat url(${stills.get(Math.round(c.start * 1000) / 1000)})` : c.colors[0] }}
                onPointerDown={(e) => grab(e, c)} onContextMenu={(e) => openMenu(e, c.id)} />
            )}
            {isLive && mode === "canvas" && !isSelected && <div className="bcanvas-hit" style={{ left: frame.x, top: frame.y, width: W, height: H, zIndex: i, transform: `rotate(${rotation}deg)` }}
              onPointerDown={(e) => grab(e, c)} onContextMenu={(e) => openMenu(e, c.id)} />}
          </div>
        );
      })}
      {mode === "canvas" && (() => {
        const handlePoint = pointOnCanvas(selected, project.width / 2, -(16 / cam.z));
        const handle = screen(handlePoint.x, handlePoint.y);
        const selectedFrame = frameScreen(selected);
        return <>
          <div className="bselected-hit" style={{ left: selectedFrame.x, top: selectedFrame.y, width: W, height: H, zIndex: cs.length + 10, transform: `rotate(${selectedRotation + cam.rotation}deg)` }}
            title={selected.boardLocked ? "Canvas locked" : "Drag to move selected canvas"}
            onPointerDown={(e) => grab(e, selected)} onContextMenu={(e) => openMenu(e, selected.id)} />
          {!selectedLocked && <button className="brotate" style={{ left: handle.x - 6, top: handle.y - 6, zIndex: cs.length + 11, transform: `rotate(${selectedRotation + cam.rotation}deg)` }}
            title={`Rotate canvas · ${selectedRotation.toFixed(1)}°`} aria-label={`Rotate selected canvas · ${selectedRotation.toFixed(1)} degrees`}
            onPointerDown={(e) => rotate(e, selected)} />}
        </>;
      })()}
    </div>
    {menu && (
      <div className="pop bmenu" style={{ left: Math.max(8, Math.min(menu.x, innerWidth - 270)), top: Math.max(8, Math.min(menu.y, innerHeight - 420)) }}>
        {mc ? <>
          <button onClick={() => { go(mc); setMenu(null); }}><Icon name="next" size={13} />Go to this canvas</button>
          <button onClick={() => { actions.settings(menu, mc.id); setMenu(null); }}><Icon name="sparkle" size={13} />Canvas settings</button>
          <span className="bsep" />
          <button onClick={() => { actions.extend(mc.id); setMenu(null); }}><Icon name="plus" size={13} />Extend</button>
          <button onClick={() => { actions.add(menu); setMenu(null); }}><Icon name="plus" size={13} />Detach</button>
          <button onClick={() => { actions.dup(mc.id); setMenu(null); }}><Icon name="frame" size={13} />Duplicate canvas</button>
          <span className="bsep" />
          <button className="danger" disabled={cs.length < 2} onClick={(e) => { actions.del(e, mc.id); setMenu(null); }}><Icon name="trash" size={13} />Delete canvas</button>
        </> : <>
          <button onClick={() => { actions.extend(selected.id); setMenu(null); }}><Icon name="plus" size={13} />Extend</button>
          <button onClick={() => { actions.add(menu); setMenu(null); }}><Icon name="plus" size={13} />Detach</button>
        </>}
        <span className="bsep" />
        {mode === "canvas" && <div className="bmenu-position" aria-label="Canvas board position">
          <label>X <input type="number" value={Math.round(menuCanvasPos.x)} disabled={menuCanvasLocked} onPointerDown={() => checkpoint()} onChange={(e) => updatePosition(menuCanvas, "x", +e.target.value)} /></label>
          <label>Y <input type="number" value={Math.round(menuCanvasPos.y)} disabled={menuCanvasLocked} onPointerDown={() => checkpoint()} onChange={(e) => updatePosition(menuCanvas, "y", +e.target.value)} /></label>
          <button title={menuCanvas.boardType === "extend" ? "Extend canvases share their source camera" : menuCanvas.boardLocked ? "Unlock canvas" : "Lock canvas"} aria-label={menuCanvas.boardLocked ? "Unlock canvas" : "Lock canvas"} disabled={menuCanvas.boardType === "extend"} onClick={() => edit((p) => { const q = entryFor(p, menuCanvas); if (q) q.boardLocked = !q.boardLocked; })}><Icon name={menuCanvas.boardLocked ? "lock" : "unlock"} size={13} /></button>
        </div>}
        <button onClick={() => { setCam(fitCam(project, size.w, size.h)); setMenu(null); }}><Icon name="zout" size={13} />Fit all canvases</button>
        <button onClick={() => { setCam(alignCam(project, menuCanvas, size.w, size.h)); setMenu(null); }}><Icon name="alignMiddle" size={13} />Align view to canvas</button>
        {Math.abs(cam.rotation) > 0.01 && <button onClick={() => { setCam({ ...cam, rotation: 0 }); setMenu(null); }}><Icon name="cycle" size={13} />Reset viewport rotation</button>}
      </div>
    )}
    </>
  );
}
