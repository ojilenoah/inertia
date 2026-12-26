import type { AlignHow } from "./editing";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { LayerMove } from "@moshion/engine";
import { keyTimes, moveLayer, ownValue, addKey, fmtClock, itemHidden, keyLookAndText, layerAt, setLayerKey, stackCompare } from "@moshion/engine";
import type { Asset, Item, Prop } from "@moshion/engine";
import { deleteSelection, useStore } from "./store";
import { sectionsFor } from "./EditPanel";
import { groupOf, itemsInGroup } from "@moshion/engine";
import { isPinned } from "@moshion/engine";
import { PINNABLE } from "./Viewer";
import { startMaskPick } from "./MaskPick";
import { Icon } from "./Icon";
import { savePreset } from "./presets";
import { align, copyKeyframe, copyStyle, copySelection, duplicateSelection, hasSelectionClipboard, pasteKeyframe, pasteSelection, pasteStyle, toggleLock, groupSelection, ungroupSelection } from "./editing";
import { importFiles, pickMedia } from "./media";
import { mergeGroupIntoShape } from "./bake";

export function layer(itemId: string, dir: LayerMove) {
  const s = useStore.getState();
  const it = s.project.items.find((i) => i.id === itemId);
  if (!it) return;
  // an item with keyframes changes layer from the keyframe at the playhead (one is added there if needed)
  if (keyTimes(it).length) { layerAtKeyframe(it, dir); return; }
  if (!moveLayer(structuredClone(s.project), itemId, dir)) {
    s.toast(dir === "front" || dir === "forward" ? `${it.name} is already in front` : `${it.name} is already at the back`);
    return;
  }
  s.edit((p) => { moveLayer(p, itemId, dir); });
  s.toast({ front: "Brought to front", forward: "Brought forward", backward: "Sent backward", back: "Sent to back" }[dir]);
}

/** Kinds of item that can mask another (anything with an outline). */
const MASKABLE = ["shape", "rect", "ellipse", "star", "image", "video", "text", "chart", "particles"];

function replaceItem(itemId: string, asset: Asset) {
  const s = useStore.getState();
  const item = s.project.items.find((q) => q.id === itemId);
  if (!item) return;

  const oldName = item.name;
  const newName = asset.name.replace(/\.[^.]+$/, "");
  if (item.kind !== "shape" && item.kind !== "image" && item.kind !== "video") {
    s.toast("Only shapes, pictures and videos can be replaced this way");
    return;
  }
  if (asset.kind !== "image" && asset.kind !== "video") {
    s.toast("Only pictures and videos can replace a track item");
    return;
  }
  if (asset.kind === "image" && !asset.url) {
    s.toast(`Couldn't replace with ${asset.name}: image data is unavailable`);
    return;
  }

  s.edit((p) => {
    const target = p.items.find((q) => q.id === itemId);
    if (!target) return;

    const w = asset.w && asset.w > 0 ? asset.w : 400;
    const h = asset.h && asset.h > 0 ? asset.h : 300;
    const scale = Math.min(p.width / w, p.height / h, asset.kind === "image" ? 800 / Math.max(w, h) : Infinity);
    target.kind = asset.kind;
    target.name = newName;
    target.w = Math.max(1, Math.round(w * scale));
    target.h = Math.max(1, Math.round(h * scale));
    target.fill = asset.kind === "image" ? `url("${asset.url}")` : "#000000";
    target.tint = "--teal";
    if (asset.kind === "video") {
      target.src = asset.id;
      target.mediaOffset = 0;
      if (item.kind !== "video") delete target.numKeys?.volume;
    } else {
      delete target.src;
      delete target.mediaOffset;
      delete target.speed;
      delete target.reverse;
      delete target.volume;
      delete target.fadeIn;
      delete target.fadeOut;
      delete target.duck;
      delete target.numKeys?.volume;
    }
    delete target.shape;
    delete target.shapeKeys;
    delete target.fillGrad;
    delete target.radius;
    delete target.hollow;
    delete target.baked;
    delete target.trackers;
    delete target.numKeys?.radius;
    delete target.numKeys?.hollow;
    delete target.colorKeys?.fill;
  });
  s.toast(`Replaced ${oldName} with ${newName}`);
}

async function replaceFromComputer(itemId: string) {
  try {
    const [file] = await pickMedia({ multiple: false, visualOnly: true });
    if (!file) return;
    if (!file.type.startsWith("image/") && !file.type.startsWith("video/")) {
      useStore.getState().toast("Choose a picture or video to replace this item");
      return;
    }
    const [asset] = await importFiles([file]);
    if (asset) replaceItem(itemId, asset);
  } catch (error) {
    useStore.getState().toast(`Couldn't replace the item: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Right-click menu on the video canvas: stacking order and quick item actions. */
export function CanvasMenu() {
  const ctx = useStore((s) => s.ui.ctx);
  const project = useStore((s) => s.project);
  const ref = useRef<HTMLDivElement>(null);
  const { setUI } = useStore.getState();
  const close = () => setUI({ ctx: null });
  const [openSubmenu, setOpenSubmenu] = useState<"with" | "for" | "replace" | null>(null);
  useEffect(() => setOpenSubmenu(null), [ctx?.itemId]);

  useEffect(() => {
    if (!ctx) return;
    const off = (e: PointerEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target)) return;
      const panel = useStore.getState().ui.panel;
      if (panel?.itemId === ctx.itemId && document.querySelector(".epanel")?.contains(target)) return;
      close();
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    const id = setTimeout(() => addEventListener("pointerdown", off, true), 0);
    addEventListener("keydown", key);
    return () => { clearTimeout(id); removeEventListener("pointerdown", off, true); removeEventListener("keydown", key); };
  }, [ctx]);

  const it = ctx ? project.items.find((i) => i.id === ctx.itemId) : undefined;
  const itemBounds = () => {
    if (!ctx) return null;
    const item = document.querySelector(`.world .obj[data-id="${CSS.escape(ctx.itemId)}"]`)?.getBoundingClientRect();
    if (!item || !item.width) return null;
    const selected = document.querySelector(".selbox")?.getBoundingClientRect();
    return {
      left: Math.min(item.left, selected?.width ? selected.left : Infinity),
      right: Math.max(item.right, selected?.width ? selected.right : -Infinity),
      top: Math.min(item.top, selected?.width ? selected.top : Infinity),
      bottom: Math.max(item.bottom, selected?.width ? selected.bottom : -Infinity),
    };
  };
  const [at, setAt] = useState<{ x: number; y: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!ctx || !el) { setAt(null); return; }
    const mw = el.offsetWidth;
    const clampX = (v: number) => Math.round(Math.max(8, Math.min(v, innerWidth - mw - 8)));
    const bounds = itemBounds();
    const desiredHeight = Math.min(440, innerHeight - 16);
    if (!bounds) { setAt({ x: clampX(ctx.x), y: 8, height: desiredHeight }); return; }
    const gap = 8;
    const below = Math.max(0, innerHeight - bounds.bottom - gap - 8);
    const above = Math.max(0, bounds.top - gap - 8);
    const placeBelow = below >= desiredHeight || below >= above;
    const available = placeBelow ? below : above;
    const height = Math.min(desiredHeight, available);
    const rawY = placeBelow ? bounds.bottom + gap : bounds.top - gap - height;
    setAt({
      x: clampX((bounds.left + bounds.right - mw) / 2),
      y: Math.round(Math.max(8, Math.min(rawY, innerHeight - height - 8))),
      height,
    });
  }, [ctx?.itemId, ctx?.x, ctx?.y, openSubmenu]);
  const x = at?.x ?? 8, y = at?.y ?? 8;
  const menuHeight = at?.height ?? Math.min(440, innerHeight - 16);
  const multiN = useStore.getState().ui.multi.length;
  // groups this item could cut (not ones it's inside)
  const maskGroups = it ? project.tracks.filter((g) => g.kind === "group" && !itemsInGroup(project, g.id).some((q) => q.id === it.id)) : [];
  const row = (label: string, keys: string, run: () => void, danger = false) => (
    <button className={"cm-row" + (danger ? " danger" : "")} onClick={() => { run(); close(); }}>
      <span>{label}</span><kbd>{keys}</kbd>
    </button>
  );
  return (
    <AnimatePresence>
      {ctx && it && (
        <motion.div
          ref={ref} className="cmenu" role="menu" style={{ left: x, top: y, height: menuHeight, visibility: at ? undefined : "hidden" }}
          initial={{ opacity: 0, scale: 0.96, y: -4 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.08 } }}
          transition={{ duration: 0.12 }}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div className="cm-head">{it.name}</div>
          <div className="cm-secs">
            {sectionsFor(it, !!groupOf(project, it)).map((sec) => (
              <button key={sec.id} title={sec.label} onClick={() => {
                const bounds = ref.current?.getBoundingClientRect();
                useStore.getState().select(it.id);
                setUI({ panel: {
                  section: sec.id, itemId: it.id, x: bounds ? (bounds.left + bounds.right) / 2 : x,
                  y: bounds?.top ?? y, anchor: bounds ? { top: bounds.top, bottom: bounds.top } : undefined,
                  abovePopup: !!bounds,
                } });
              }}>
                <Icon name={sec.icon} />
              </button>
            ))}
            {/* lock: this item, or all the selected ones when it's one of them */}
            {(() => {
              const multi = useStore.getState().ui.multi, ids = multi.includes(it.id) && multi.length > 1 ? multi : [it.id];
              const allLocked = ids.every((id) => project.items.find((q) => q.id === id)?.locked);
              return (
                <button className="cm-lock" title={`${allLocked ? "Unlock" : "Lock"}${ids.length > 1 ? ` ${ids.length} selected` : ""} · Ctrl+Shift+L`} onClick={() => { toggleLock(ids); close(); }}>
                  <Icon name={allLocked ? "unlock" : "lock"} />
                </button>
              );
            })()}
          </div>
          {/* stacking, then the everyday actions: one row of buttons */}
          <div className="cm-tools">
            {([["front", "tofront", "Bring to front", "Ctrl+Shift+]"], ["forward", "forward", "Bring forward", "Ctrl+]"], ["backward", "backward", "Send backward", "Ctrl+["], ["back", "toback", "Send to back", "Ctrl+Shift+["]] as const).map(([dir, ic, tip, keys]) => (
              <button key={dir} title={`${tip} · ${keys}`} aria-label={tip} onClick={() => { layer(it.id, dir); close(); }}><Icon name={ic} /></button>
            ))}
            <i className="cm-vsep" />
            <button title="Duplicate · Ctrl+D" aria-label="Duplicate" onClick={() => { duplicate(it.id); close(); }}><Icon name="dup" /></button>
            {it.kind === "text" && <button title="Edit text · double-click" aria-label="Edit text" onClick={() => { setUI({ editingText: it.id }); close(); }}><Icon name="type" /></button>}
            {PINNABLE(it) && <button className={isPinned(it) ? "on" : ""} title="Corner pin: drag each corner on its own" aria-label="Corner pin" onClick={() => { useStore.getState().select(it.id); setUI({ pinning: it.id, mode3d: false, ctx: null }); }}><Icon name="pin" /></button>}
            <button className="danger" title={`${multiN > 1 ? `Delete ${multiN} items` : "Delete"} · Del`} aria-label="Delete" onClick={() => { deleteSelection(); close(); }}><Icon name="trash" /></button>
          </div>
          <div className="cm-pair">
            <button title="Copy selected item(s) · Ctrl+C" onClick={() => { copySelection(it.id); close(); }}>Copy</button>
            <button title="Paste copied item(s) · Ctrl+V" disabled={!hasSelectionClipboard()} onClick={() => { pasteSelection(); close(); }}>Paste</button>
          </div>
          <div className="cm-align" title={it.mask?.inside ? "Line up with the item it's inside" : "Line up (one item: with the canvas)"}>
            {(["left", "hcenter", "right", "top", "vcenter", "bottom", "hspread", "vspread"] as const).map((k) => <AlignBtn key={k} k={k} close={close} />)}
          </div>
          <div className="cm-sep" />
          <div className="cm-pair">
            <button title="Copy style · Ctrl+Alt+C" onClick={() => { copyStyle(); close(); }}>Copy style</button>
            <button title="Paste style · Ctrl+Alt+V" onClick={() => { pasteStyle(); close(); }}>Paste style</button>
            <button title="Copy keyframe · Alt+C" onClick={() => { copyKeyframe(); close(); }}>Copy key</button>
            <button title="Paste keyframe · Alt+V" onClick={() => { pasteKeyframe(); close(); }}>Paste key</button>
          </div>
          <div className="cm-sep" />
          {multiN > 1 && useStore.getState().ui.multi.includes(it.id) && row(`Group ${multiN} items`, "Ctrl+G", () => groupSelection())}
          {groupOf(project, it) && row(`Ungroup ${groupOf(project, it)!.name}`, "Ctrl+Shift+G", () => ungroupSelection())}
          {groupOf(project, it) && row(`Merge ${groupOf(project, it)!.name} into one shape`, "", () => mergeGroupIntoShape(groupOf(project, it)!.id))}
          {/* masks: this item cut by another, or this item cutting a group */}
          {it.mask
            ? row(`Unmask (by ${project.items.find((i) => i.id === it.mask!.by)?.name ?? project.tracks.find((g) => g.id === it.mask!.by)?.name ?? "a shape"})`, "", () => useStore.getState().edit((p) => { const q = p.items.find((i) => i.id === it.id); if (q) delete q.mask; }))
            : <button className="cm-row" onClick={() => setOpenSubmenu(openSubmenu === "with" ? null : "with")}><span>Mask with…</span><kbd className="cm-keep">{openSubmenu === "with" ? "▴" : "▾"}</kbd></button>}
          {!it.mask && openSubmenu === "with" && (
            <div className="cm-masks">
              <button className="cm-row cm-pick" onClick={() => startMaskPick(it.id, "with")}><span>Pick on the canvas or tracks</span><kbd className="cm-keep">◎</kbd></button>
              {project.items.filter((i) => i.id !== it.id && MASKABLE.includes(i.kind)).map((m) => (
                <button key={m.id} className="cm-row" onClick={() => {
                  useStore.getState().edit((p) => { const q = p.items.find((i) => i.id === it.id); if (q) q.mask = { by: m.id, inside: m.kind === "text" ? undefined : true }; });
                  useStore.getState().toast(`Masked by ${m.name}`);
                  close();
                }}><span>{m.name}</span><kbd className="cm-keep">{m.kind === "shape" ? m.shape?.type ?? "shape" : m.kind}</kbd></button>
              ))}
              {maskGroups.map((g) => (
                <button key={g.id} className="cm-row" onClick={() => {
                  useStore.getState().edit((p) => { const q = p.items.find((i) => i.id === it.id); if (q) q.mask = { by: g.id, inside: true }; });
                  useStore.getState().toast(`Masked by ${g.name}`);
                  close();
                }}><span>{g.name}</span><kbd className="cm-keep">group</kbd></button>
              ))}
              {!project.items.some((i) => i.id !== it.id && MASKABLE.includes(i.kind)) && <span className="cm-empty">Add a shape, image or video first</span>}
            </div>
          )}
          <button className="cm-row" onClick={() => setOpenSubmenu(openSubmenu === "for" ? null : "for")}><span>Use as mask for…</span><kbd className="cm-keep">{openSubmenu === "for" ? "▴" : "▾"}</kbd></button>
          {openSubmenu === "for" && (
            <div className="cm-masks">
              <button className="cm-row cm-pick" onClick={() => startMaskPick(it.id, "for")}><span>Pick on the canvas or tracks</span><kbd className="cm-keep">◎</kbd></button>
              {maskGroups.map((g) => (
                <button key={g.id} className="cm-row" onClick={() => {
                  useStore.getState().edit((p) => { const tr = p.tracks.find((t) => t.id === g.id); if (tr) tr.mask = { by: it.id, inside: true }; });
                  useStore.getState().toast(`${it.name} now masks the group ${g.name}`);
                  close();
                }}><span>{g.name}</span><kbd className="cm-keep">group</kbd></button>
              ))}
            </div>
          )}
          {groupOf(project, it) && row(`Mask the whole group…`, "", () => setUI({ ctx: null, panel: { section: "transform", itemId: null, trackId: groupOf(project, it)!.id, x: ctx!.x, y: ctx!.y } }))}
          {row("Save as preset", "", () => savePreset(it))}
          {(it.kind === "shape" || it.kind === "image" || it.kind === "video") && row("Replace with…", "", () => { void replaceFromComputer(it.id); })}
          {keyTimes(it).length > 0 && row("Clear all keyframes", "", () => {
            const s = useStore.getState();
            s.edit((p) => { const x = p.items.find((q) => q.id === it.id); if (!x) return; for (const k of Object.keys(x.keys) as (keyof typeof x.keys)[]) { x.base[k] = ownValue(x, k, s.t); delete x.keys[k]; } delete x.lookKeys; delete x.textKeys; delete x.numKeys; delete x.colorKeys; delete x.shapeKeys; delete x.bentoKeys; x.fx?.forEach((f) => delete f.keys); });
            s.toast("Keyframes cleared · Ctrl+Z brings them back");
          }, true)}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function duplicate(itemId: string) {
  const multi = useStore.getState().ui.multi;
  duplicateSelection(multi.length > 1 && multi.includes(itemId) ? multi : [itemId]);
}

/* align buttons: a guide line and the bars that line up against it */
const AL: Record<AlignHow, [string, string]> = {
  left: ["Align left edges", "alignLeft"],
  hcenter: ["Centre across", "alignCenter"],
  right: ["Align right edges", "alignRight"],
  top: ["Align top edges", "alignTop"],
  vcenter: ["Centre up and down", "alignMiddle"],
  bottom: ["Align bottom edges", "alignBottom"],
  hspread: ["Spread out evenly across", "alignHorizontalSpace"],
  vspread: ["Spread out evenly up and down", "alignVerticalSpace"],
};
function AlignBtn({ k, close }: { k: AlignHow; close: () => void }) {
  const [tip, icon] = AL[k];
  return (
    <button title={tip} onClick={() => { align(k); close(); }}>
      <Icon name={icon} size={15} />
    </button>
  );
}

/** Change an animated item's layer from the playhead on, as a keyframe. */
function layerAtKeyframe(it: Item, dir: LayerMove) {
  const s = useStore.getState(), t = s.t, p = s.project;
  const here = p.items.filter((o) => o.kind !== "audio" && o.kind !== "motion" && !itemHidden(p, o) && t >= o.start && t < o.end).sort(stackCompare(p, t));
  const i = here.findIndex((o) => o.id === it.id);
  // every item's place in the stack as one number (its layer, then its track), so the item can land
  // exactly one step up or down: between its new neighbours, never jumping past anything else
  const N = p.tracks.length + 1;
  const rank = (o: Item) => p.tracks.length - p.tracks.findIndex((tr) => tr.id === o.trackId);
  const z = (o: Item) => layerAt(o, t - o.start) + rank(o) / N;
  const rest = here.filter((o) => o.id !== it.id); // the stack without this item, back to front
  let target: number | null = null;
  if (dir === "front") target = i === here.length - 1 ? null : z(rest[rest.length - 1]) + 1;
  else if (dir === "back") target = i === 0 ? null : z(rest[0]) - 1;
  else if (dir === "forward") { const a = here[i + 1], a2 = here[i + 2]; target = a ? (a2 ? (z(a) + z(a2)) / 2 : z(a) + 1) : null; }
  else { const b = here[i - 1], c2 = here[i - 2]; target = b ? (c2 ? (z(b) + z(c2)) / 2 : z(b) - 1) : null; }
  const v = target == null ? null : target - rank(it) / N;
  if (v == null || i < 0) { s.toast(dir === "front" || dir === "forward" ? `${it.name} is already in front here` : `${it.name} is already at the back here`); return; }
  const local = t - it.start;
  const at = keyTimes(it).find((k) => Math.abs(k - local) <= 0.02) ?? local;
  const added = Math.abs(at - local) < 1e-9 && !keyTimes(it).some((k) => Math.abs(k - local) <= 0.02);
  s.edit((d) => {
    const q = d.items.find((o) => o.id === it.id)!;
    if (added) {
      const animated = (Object.keys(q.keys) as Prop[]).filter((pp) => q.keys[pp]?.length);
      for (const pp of animated) addKey(q, pp, at);
      keyLookAndText(q, at);
    }
    setLayerKey(q, at, v!);
  });
  s.toast(`${{ front: "Brought to front", forward: "Brought forward", backward: "Sent backward", back: "Sent to back" }[dir]} from ${fmtClock(it.start + at)}${added ? " · keyframe added" : ""}`);
}
