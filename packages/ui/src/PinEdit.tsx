import { useEffect } from "react";
import { createPortal } from "react-dom";
import type { Item, ItemState } from "@moshion/engine";
import { itemState } from "@moshion/engine";
import { pinAt, pinQuad, setPinCorner, clearPin, ITEM_PERSPECTIVE, isPinned } from "@moshion/engine";
import { useStore } from "./store";

type P2 = [number, number];

/**
 * Corner pin: the item's four corners, each draggable on its own; the item warps in perspective to fit.
 * Drawn in the item's own frame (it turns and scales with the item). Shift keeps a corner moving straight
 * (across or up/down); right-click (long-press) a corner puts it back. With keyframes, a change goes into the
 * keyframe at the playhead, so the pin can animate.
 * `edit` false: only the outline of a pinned item (while it's selected but not being pinned).
 */
export function PinEditor({ item, s, k, edit, onGuides }: { item: Item; s: ItemState; k: number; edit: boolean; onGuides?: (guides: { v?: number; h?: number }) => void }) {
  const t = useStore((x) => x.t);
  const project = useStore((x) => x.project);
  const snap = useStore((x) => x.ui.snap);
  const local = t - item.start;
  const off = pinAt(item, local) ?? [[0, 0], [0, 0], [0, 0], [0, 0]];
  const quad = pinQuad(item.w, item.h, off).map(([x, y]) => [x + item.w / 2, y + item.h / 2] as P2);
  const mirrorX = item.mirrorX && !isPinned(item) ? -1 : 1, mirrorY = item.mirrorY && !isPinned(item) ? -1 : 1;
  const sc = Math.max(0.02, Math.abs(s.scale)), u = 1 / (k * sc); // one screen px in the item's own px

  const stop = () => useStore.getState().setUI({ pinning: null });
  useEffect(() => {
    if (!edit) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" || e.key === "Enter") { e.stopPropagation(); stop(); } };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, [edit]);

  const down = (e: React.PointerEvent, i: number) => {
    if (e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    const st = useStore.getState();
    st.checkpoint();
    const sx = e.clientX, sy = e.clientY, o0 = off[i];
    const ang = (s.rz * Math.PI) / 180, ca = Math.cos(ang), sa = Math.sin(ang);
    const baseCorners: P2[] = [[-item.w / 2, -item.h / 2], [item.w / 2, -item.h / 2], [item.w / 2, item.h / 2], [-item.w / 2, item.h / 2]];
    const scale = s.scale || 1;
    const ownTargets = quad.filter((_, j) => j !== i).map(([px, py]) => {
      const x = px - item.w / 2, y = py - item.h / 2;
      return [
        s.x + (x * mirrorX * ca - y * mirrorY * sa) * scale,
        s.y + (x * mirrorX * sa + y * mirrorY * ca) * scale,
      ] as P2;
    });
    const otherTargets = project.items.flatMap((other) => {
      if (other.id === item.id || ["audio", "camera", "effect"].includes(other.kind)) return [];
      const state = itemState(project, other, t);
      if (!state.visible) return [];
      const corners = pinQuad(other.w, other.h, pinAt(other, t - other.start) ?? [[0, 0], [0, 0], [0, 0], [0, 0]]);
      const angle = (state.rz * Math.PI) / 180, oc = Math.cos(angle), os = Math.sin(angle);
      const mx = other.mirrorX && !isPinned(other) ? -1 : 1, my = other.mirrorY && !isPinned(other) ? -1 : 1;
      return corners.map(([x, y]) => [
        state.x + (x * mx * oc - y * my * os) * state.scale,
        state.y + (x * mx * os + y * my * oc) * state.scale,
      ] as P2);
    });
    const targets = [...ownTargets, ...otherTargets];
    const mv = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / k, dy = (ev.clientY - sy) / k;
      // the pointer's movement along the item's own (turned, scaled) sides
      let lx = ((dx * ca + dy * sa) / sc) * mirrorX, ly = ((-dx * sa + dy * ca) / sc) * mirrorY;
      if (ev.shiftKey) { if (Math.abs(lx) > Math.abs(ly)) ly = 0; else lx = 0; }
      let to: P2 = [o0[0] + lx, o0[1] + ly];
      const guides: { v?: number; h?: number } = {};
      if (snap && !ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey) {
        const x = baseCorners[i][0] + to[0], y = baseCorners[i][1] + to[1];
        let worldX = s.x + (x * mirrorX * ca - y * mirrorY * sa) * scale;
        let worldY = s.y + (x * mirrorX * sa + y * mirrorY * ca) * scale;
        const tol = 10 / k, beforeX = worldX, beforeY = worldY;
        let bestX = tol, bestY = tol, snapX: number | undefined, snapY: number | undefined;
        for (const [targetX, targetY] of targets) {
          const dx = Math.abs(beforeX - targetX), dy = Math.abs(beforeY - targetY);
          if (dx < bestX) { bestX = dx; snapX = targetX; }
          if (dy < bestY) { bestY = dy; snapY = targetY; }
        }
        if (snapX != null) { worldX = snapX; guides.v = snapX; }
        if (snapY != null) { worldY = snapY; guides.h = snapY; }
        if (guides.v != null || guides.h != null) {
          const wx = worldX - s.x, wy = worldY - s.y;
          const localX = ((wx * ca + wy * sa) / scale) * mirrorX;
          const localY = ((-wx * sa + wy * ca) / scale) * mirrorY;
          to = [localX - baseCorners[i][0], localY - baseCorners[i][1]];
        }
        if (Math.abs(worldX - beforeX) < 1e-6) delete guides.v;
        if (Math.abs(worldY - beforeY) < 1e-6) delete guides.h;
      }
      onGuides?.(guides);
      to = [Math.round(to[0] * 10) / 10, Math.round(to[1] * 10) / 10];
      st.edit((p) => { const it = p.items.find((q) => q.id === item.id); if (it) setPinCorner(it, useStore.getState().t, i, to); }, false);
    };
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); onGuides?.({}); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  };
  const resetCorner = (e: React.MouseEvent, i: number) => {
    e.preventDefault(); e.stopPropagation();
    const st = useStore.getState();
    st.edit((p) => { const it = p.items.find((q) => q.id === item.id); if (it) setPinCorner(it, st.t, i, [0, 0]); });
  };
  const resetAll = () => {
    const st = useStore.getState();
    st.edit((p) => { const it = p.items.find((q) => q.id === item.id); if (it) clearPin(it); });
    st.toast("Corner pin removed");
  };
  const top = document.querySelector<HTMLElement>(".mo");
  const d = quad.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join("") + "Z";

  return (
    <div className="pinframe" style={{ left: s.x - item.w / 2, top: s.y - item.h / 2, width: item.w, height: item.h,
      transform: `perspective(${ITEM_PERSPECTIVE}px) translateZ(${s.z}px) rotateX(${s.rx}deg) rotateY(${s.ry}deg) rotateZ(${s.rz}deg) scale(${s.scale}) scaleX(${mirrorX}) scaleY(${mirrorY})` }}>
      <svg width={item.w} height={item.h} style={{ overflow: "visible" }}>
        <path d={d} className={"pinquad" + (edit ? " on" : "")} strokeWidth={1.5 * u} />
        {edit && quad.map(([x, y], i) => (
          <g key={i} className="pincorner" onPointerDown={(e) => down(e, i)} onContextMenu={(e) => resetCorner(e, i)} data-nolongpress={undefined}>
            <circle cx={x} cy={y} r={16 * u} className="pinhit" />
            <circle cx={x} cy={y} r={7 * u} strokeWidth={2 * u} />
          </g>
        ))}
      </svg>
      {edit && top && createPortal(
        <div className="linehint"><b>Corner pin</b><span>drag the corners · Shift: straight</span>
          <button className="ghost" onClick={resetAll}>Reset</button>
          <button onClick={stop}>Done</button>
        </div>, top)}
    </div>
  );
}
