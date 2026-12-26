import type { Item, Keyframe, Project, Prop } from "@moshion/engine";
import { groupItems, groupOf, groupTracks, moveLayer, orderTracks, rowBelow, uid, ungroupTrack } from "@moshion/engine";
import type { Track } from "@moshion/engine";
import { LOOK_KEYS, removeLookAndTextKeys, allKeyTimes, bentoAt, colorAt, itemState, keyAt, lookAt, numAt, ownValue, setBento, setColor, setLook, setNum, setValue, setShape, setText, shapeAt, textAt } from "@moshion/engine";
import type { BentoSpec, ColorKey, LookKey, NumKey, ShapeSpec } from "@moshion/engine";
import { useStore } from "./store";
import { maskFollowers } from "./extras";

/* ---------------- copy / paste a keyframe ---------------- */
interface KeyClip { props: Partial<Record<Prop, number>>; look: Partial<Record<LookKey, number>>; nums: Partial<Record<NumKey, number>>; colors: Partial<Record<ColorKey, string>>; text?: string; shape?: ShapeSpec; bento?: BentoSpec; bentoImages?: Item["bentoImages"]; from?: string }
let keyClip: KeyClip | null = null;

/** Copy the values of every setting animated on the selected item, at the playhead (or on `itemId` at time `at`). */
export function copyKeyframe(itemId?: string, at?: number) {
  const s = useStore.getState();
  const it = s.project.items.find((i) => i.id === (itemId ?? s.selected));
  if (!it) { s.toast("Select an item first"); return; }
  const T = at ?? s.t;
  const local = T - it.start;
  const clip: KeyClip = { props: {}, look: {}, nums: {}, colors: {} };
  for (const p of Object.keys(it.keys) as Prop[]) if (it.keys[p]?.length) clip.props[p] = ownValue(it, p, T);
  if (!Object.keys(clip.props).length) for (const p of ["x", "y", "rz", "scale", "opacity"] as Prop[]) clip.props[p] = ownValue(it, p, T);
  const look = lookAt(it, local);
  for (const k of LOOK_KEYS) if (it.lookKeys?.[k]?.length) clip.look[k] = look[k];
  for (const k of Object.keys(it.numKeys ?? {}) as NumKey[]) clip.nums[k] = numAt(it, k, local);
  for (const k of Object.keys(it.colorKeys ?? {}) as ColorKey[]) clip.colors[k] = colorAt(it, k, local);
  // what the text says and the shape it has, when those change at keyframes
  if (it.textKeys?.length) clip.text = textAt(it, local).text;
  if (it.shapeKeys?.length) clip.shape = JSON.parse(JSON.stringify(shapeAt(it, local).spec));
  if (it.kind === "bento" && allKeyTimes(it).length) {
    clip.bento = JSON.parse(JSON.stringify(bentoAt(it, local)));
    clip.bentoImages = JSON.parse(JSON.stringify(it.bentoImages ?? []));
  }
  clip.from = it.id;
  keyClip = clip;
  s.toast(itemId ? "Keyframe settings copied · right-click another keyframe › Paste settings" : "Keyframe copied · select an item, move the playhead and paste (Alt+V)");
}
/** Is there a copied keyframe to paste? */
export const hasKeyClip = () => !!keyClip;
/** Paste the copied keyframe at the playhead on the selected item(s). */
export function pasteKeyframe(itemId?: string, at?: number) {
  const s = useStore.getState();
  if (!keyClip) { s.toast("Copy a keyframe first (Alt+C)"); return; }
  const ids = itemId ? [itemId] : s.ui.multi.length ? s.ui.multi : s.selected ? [s.selected] : [];
  if (!ids.length) { s.toast("Select an item first"); return; }
  const c = keyClip, T = at ?? s.t;
  s.edit((p) => {
    for (const id of ids) {
      const it = p.items.find((i) => i.id === id); if (!it) continue;
      // a pasted keyframe is a keyframe: make sure the item has one here before setting values
      if (!allKeyTimes(it).length) for (const pr of Object.keys(c.props) as Prop[]) { (it.keys[pr] ??= []).push({ t: Math.max(0, T - it.start), v: ownValue(it, pr, T), ease: "ease" }); }
      for (const [pr, v] of Object.entries(c.props) as [Prop, number][]) setValue(it, pr, T, v);
      for (const [k, v] of Object.entries(c.look) as [LookKey, number][]) setLook(it, k, T, v);
      for (const [k, v] of Object.entries(c.nums) as [NumKey, number][]) setNum(it, k, T, v);
      for (const [k, v] of Object.entries(c.colors) as [ColorKey, string][]) setColor(it, k, T, v);
      if (c.text != null && it.kind === "text") setText(it, T, c.text);
      if (c.shape && it.kind === "shape") setShape(it, T, JSON.parse(JSON.stringify(c.shape)));
      if (c.bento && it.kind === "bento") {
        const images = new Map([...(it.bentoImages ?? []), ...(c.bentoImages ?? [])].map((image) => [image.id, image]));
        it.bentoImages = JSON.parse(JSON.stringify([...images.values()]));
        setBento(it, T, JSON.parse(JSON.stringify(c.bento)));
      }
    }
  });
  s.toast(`Keyframe pasted${ids.length > 1 ? ` on ${ids.length} items` : ""}`);
}
/** Is there a keyframe under the playhead on this item? */
export const keyHere = (it: Item, t: number) => keyAt(allKeyTimes(it), t - it.start) != null;

/* ---------------- copy / paste style ---------------- */
const STYLE_KEYS: (keyof Item)[] = ["fill", "stroke", "radius", "look", "fx", "blend", "color", "fontFamily", "fontWeight", "italic", "underline", "letterSpacing",
  "lineHeight", "textCase", "textBg", "textPad", "textGradient", "textShadow", "bgOpacity", "wordSpacing", "fit"];
let styleClip: { from: Item["kind"]; style: Partial<Item> } | null = null;
export function copyStyle() {
  const s = useStore.getState();
  const it = s.project.items.find((i) => i.id === s.selected);
  if (!it) { s.toast("Select an item first"); return; }
  const style: Partial<Item> = {};
  for (const k of STYLE_KEYS) if (it[k] !== undefined) (style as Record<string, unknown>)[k] = JSON.parse(JSON.stringify(it[k]));
  if (it.shape) style.shape = JSON.parse(JSON.stringify(it.shape));
  if (it.line) style.line = { ...it.line, pts: [] } as Item["line"];
  styleClip = { from: it.kind, style };
  s.toast("Style copied");
}
export function pasteStyle() {
  const s = useStore.getState();
  if (!styleClip) { s.toast("Copy a style first (Ctrl+Alt+C)"); return; }
  const ids = s.ui.multi.length ? s.ui.multi : s.selected ? [s.selected] : [];
  if (!ids.length) { s.toast("Select an item first"); return; }
  const c = styleClip;
  s.edit((p) => {
    for (const id of ids) {
      const it = p.items.find((i) => i.id === id); if (!it) continue;
      for (const [k, v] of Object.entries(c.style)) {
        if (k === "shape") { if (it.kind === "shape") it.shape = JSON.parse(JSON.stringify(v)); continue; }
        if (k === "line") { if (it.line && v) { const l = v as NonNullable<Item["line"]>; it.line = { ...it.line, width: l.width, color: l.color, dash: l.dash, arrow: l.arrow, cap: l.cap, marchingAnts: l.marchingAnts, marchingSpeed: l.marchingSpeed }; } continue; }
        if (k === "fill" && (it.kind === "text" || it.kind === "line")) continue;
        (it as unknown as Record<string, unknown>)[k] = JSON.parse(JSON.stringify(v));
      }
    }
  });
  s.toast(`Style pasted${ids.length > 1 ? ` on ${ids.length} items` : ""}`);
}

/* ---------------- align & distribute ---------------- */
export type AlignHow = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom" | "hspread" | "vspread";
function box(project: Project, it: Item, t: number) {
  const s = itemState(project, it, t);
  const w = it.w * s.scale, h = it.h * s.scale;
  return { x0: s.x - w / 2, x1: s.x + w / 2, y0: s.y - h / 2, y1: s.y + h / 2, cx: s.x, cy: s.y };
}
/** Line up the selected items (or one item with the canvas). */
export function align(how: AlignHow) {
  const s = useStore.getState();
  const ids = s.ui.multi.length ? s.ui.multi : s.selected ? [s.selected] : [];
  const items = s.project.items.filter((i) => ids.includes(i.id));
  if (!items.length) return;
  const boxes = items.map((it) => ({ it, b: box(s.project, it, s.t) }));
  const one = items.length === 1;
  // one item placed inside another lines up with its container; otherwise with the canvas
  const host = one && items[0].mask?.inside ? s.project.items.find((i) => i.id === items[0].mask!.by) : undefined;
  const hb = host ? box(s.project, host, s.t) : null;
  const all = one ? (hb ?? { x0: 0, x1: s.project.width, y0: 0, y1: s.project.height }) : {
    x0: Math.min(...boxes.map((q) => q.b.x0)), x1: Math.max(...boxes.map((q) => q.b.x1)), y0: Math.min(...boxes.map((q) => q.b.y0)), y1: Math.max(...boxes.map((q) => q.b.y1)),
  };
  const moves = new Map<string, [number, number]>();
  if (how === "hspread" || how === "vspread") {
    if (boxes.length < 3) { s.toast("Select three or more items to spread them out"); return; }
    const hz = how === "hspread", sorted = [...boxes].sort((a, b) => (hz ? a.b.cx - b.b.cx : a.b.cy - b.b.cy));
    const first = hz ? sorted[0].b.cx : sorted[0].b.cy, last = hz ? sorted[sorted.length - 1].b.cx : sorted[sorted.length - 1].b.cy;
    sorted.forEach((q, i) => { const target = first + ((last - first) * i) / (sorted.length - 1); moves.set(q.it.id, hz ? [target - q.b.cx, 0] : [0, target - q.b.cy]); });
  } else {
    for (const { it, b } of boxes) {
      const dx = how === "left" ? all.x0 - b.x0 : how === "right" ? all.x1 - b.x1 : how === "hcenter" ? (all.x0 + all.x1) / 2 - b.cx : 0;
      const dy = how === "top" ? all.y0 - b.y0 : how === "bottom" ? all.y1 - b.y1 : how === "vcenter" ? (all.y0 + all.y1) / 2 - b.cy : 0;
      moves.set(it.id, [dx, dy]);
    }
  }
  s.edit((p) => {
    for (const [id, [dx, dy]] of moves) {
      const it = p.items.find((i) => i.id === id); if (!it) continue;
      if (dx) setValue(it, "x", s.t, Math.round(ownValue(it, "x", s.t) + dx));
      if (dy) setValue(it, "y", s.t, Math.round(ownValue(it, "y", s.t) + dy));
    }
  });
}

/** Move the selected items by a few pixels (arrow keys). */
export function nudge(dx: number, dy: number) {
  const s = useStore.getState();
  const sel = s.ui.multi.length ? s.ui.multi : s.selected ? [s.selected] : [];
  if (!sel.length) return false;
  const ids = [...sel, ...maskFollowers(s.project, sel)]; // what they mask comes along
  s.edit((p) => {
    for (const id of ids) {
      const it = p.items.find((i) => i.id === id); if (!it) continue;
      if (dx) setValue(it, "x", s.t, ownValue(it, "x", s.t) + dx);
      if (dy) setValue(it, "y", s.t, ownValue(it, "y", s.t) + dy);
    }
  });
  return true;
}

/* ---------------- several keyframes at once ---------------- */
type KeyCopy = { dt: number; vals: Partial<Record<Prop, { v: number; ease: Keyframe["ease"] }>> }[];
let pickClip: KeyCopy | null = null;
type SelectionClip =
  | { projectId: string; kind: "items"; items: Item[] }
  | { projectId: string; kind: "group"; rootId: string; tracks: Track[]; items: Item[]; transitions: Project["transitions"] };
let selectionClip: SelectionClip | null = null;
/** Copy the picked keyframes (their position, size, turn and opacity values, and spacing). */
export function copyPickedKeys(): boolean {
  const s = useStore.getState(), all = s.ui.keySel ?? [];
  // copies from one clip: the selected one if it has picked keys, else the first
  const ks = all.find((q) => q.itemId === s.selected) ?? all[0];
  const it = ks && s.project.items.find((i) => i.id === ks.itemId);
  if (!ks || !it || !ks.times.length) return false;
  pickClip = ks.times.map((t) => ({
    dt: t - ks.times[0],
    vals: Object.fromEntries((Object.keys(it.keys) as Prop[]).flatMap((p) => { const k = it.keys[p]?.find((q) => Math.abs(q.t - t) < 1e-3); return k ? [[p, { v: k.v, ease: k.ease }]] : []; })),
  }));
  selectionClip = null;
  s.toast(`${ks.times.length} keyframe${ks.times.length === 1 ? "" : "s"} copied`);
  return true;
}
/** Paste copied keyframes into the selected item, starting at the playhead. */
export function pastePickedKeys(): boolean {
  const s = useStore.getState(), it = s.project.items.find((i) => i.id === s.selected);
  if (!pickClip || !it) return false;
  const at = s.t - it.start, clip = pickClip;
  s.edit((p) => {
    const d = p.items.find((i) => i.id === it.id)!;
    for (const c of clip) for (const [pp, kv] of Object.entries(c.vals) as [Prop, { v: number; ease: Keyframe["ease"] }][]) {
      const ks = (d.keys[pp] ??= []), t = Math.min(at + c.dt, d.end - d.start);
      const hit = ks.find((q) => Math.abs(q.t - t) < 1e-3);
      if (hit) { hit.v = kv.v; hit.ease = kv.ease; } else { ks.push({ t, v: kv.v, ease: kv.ease }); ks.sort((a, b) => a.t - b.t); }
    }
  });
  s.toast(`${clip.length} keyframe${clip.length === 1 ? "" : "s"} pasted`);
  return true;
}
/** Delete the picked keyframes. */
export function deletePickedKeys(): boolean {
  const s = useStore.getState(), all = s.ui.keySel ?? [];
  const n = all.reduce((m, q) => m + q.times.length, 0);
  if (!n) return false;
  s.edit((p) => {
    for (const ks of all) {
      const d = p.items.find((i) => i.id === ks.itemId); if (!d) continue;
      for (const t of ks.times) { for (const k of Object.keys(d.keys) as Prop[]) d.keys[k] = d.keys[k]?.filter((q) => Math.abs(q.t - t) >= 1e-3); removeLookAndTextKeys(d, t); }
    }

  });
  s.setUI({ keySel: null });
  s.toast(`${n} keyframe${n === 1 ? "" : "s"} deleted`);
  return true;
}


const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function groupTracksIn(project: Project, rootId: string) {
  const ids = new Set([rootId]);
  for (let changed = true; changed;) {
    changed = false;
    for (const track of project.tracks) {
      if (track.parent && ids.has(track.parent) && !ids.has(track.id)) {
        ids.add(track.id);
        changed = true;
      }
    }
  }
  return project.tracks.filter((track) => ids.has(track.id));
}

function selectedGroupId(project: Project, selectedId?: string) {
  if (selectedId) return null;
  const s = useStore.getState();
  const id = s.ui.selGroup ?? (s.ui.selTracks.length === 1 ? s.ui.selTracks[0] : null);
  return id && project.tracks.some((track) => track.id === id && track.kind === "group") ? id : null;
}

function selectedItemIds(selectedId?: string) {
  const s = useStore.getState();
  if (selectedId && s.ui.multi.length > 1 && s.ui.multi.includes(selectedId)) return s.ui.multi;
  if (selectedId) return [selectedId];
  if (s.ui.multi.length) return s.ui.multi;
  return s.selected ? [s.selected] : [];
}

/** Copy the selected canvas items, multiselection, or group for Ctrl+C / Ctrl+V. */
export function copySelection(selectedId?: string) {
  const s = useStore.getState();
  const gid = selectedGroupId(s.project, selectedId);
  if (gid) {
    const tracks = groupTracksIn(s.project, gid);
    const trackIds = new Set(tracks.map((track) => track.id));
    selectionClip = {
      projectId: s.project.id,
      kind: "group",
      rootId: gid,
      tracks: clone(tracks),
      items: clone(s.project.items.filter((item) => trackIds.has(item.trackId))),
      transitions: clone(s.project.transitions.filter((transition) => trackIds.has(transition.trackId))),
    };
    pickClip = null;
    s.toast("Group copied · paste to duplicate the whole group");
    return true;
  }

  const ids = new Set(selectedItemIds(selectedId));
  const items = s.project.items.filter((item) => ids.has(item.id));
  if (!items.length) { s.toast("Select an item or group first"); return false; }
  selectionClip = { projectId: s.project.id, kind: "items", items: clone(items) };
  pickClip = null;
  s.toast(`${items.length === 1 ? "Item" : `${items.length} items`} copied · Ctrl+V to paste`);
  return true;
}

export const hasSelectionClipboard = () => selectionClip !== null;

function offsetItem(item: Item, dx = 40, dy = 40) {
  item.base.x += dx;
  item.base.y += dy;
  item.keys.x?.forEach((key) => { key.v += dx; });
  item.keys.y?.forEach((key) => { key.v += dy; });
}

function remapItemRefs(item: Item, itemIds: Map<string, string>, trackIds?: Map<string, string>) {
  const remap = (id: string) => itemIds.get(id) ?? trackIds?.get(id);
  if (item.mask) item.mask.by = remap(item.mask.by) ?? item.mask.by;
  if (item.parentLink) item.parentLink.id = remap(item.parentLink.id) ?? item.parentLink.id;
}

function pasteItems(project: Project, sources: Item[]) {
  const idMap = new Map(sources.map((item) => [item.id, uid("item")]));
  const clones = sources.map((source) => {
    const item = clone(source);
    item.id = idMap.get(source.id)!;
    item.name = `${source.name} copy`;
    const sourceTrack = project.tracks.find((track) => track.id === source.trackId);
    const fallbackTrack = sourceTrack ?? project.tracks.find((track) => track.kind === (item.kind === "audio" ? "audio" : "video"));
    if (!fallbackTrack) throw new Error(`No compatible track is available for ${source.name}`);
    item.trackId = rowBelow(project, fallbackTrack.id, item.start, item.end);
    offsetItem(item);
    remapItemRefs(item, idMap);
    project.items.push(item);
    if (item.kind !== "audio") moveLayer(project, item.id, "forward");
    return item;
  });
  return clones;
}

function pasteGroup(project: Project, clip: Extract<SelectionClip, { kind: "group" }>) {
  const sourceRoot = clip.tracks.find((track) => track.id === clip.rootId);
  if (!sourceRoot) throw new Error("The copied group is incomplete");
  const trackIds = new Map(clip.tracks.map((track) => [track.id, uid(track.kind === "group" ? "group" : "track")]));
  const itemIds = new Map(clip.items.map((item) => [item.id, uid("item")]));
  const tracks = clip.tracks.map((source) => {
    const track = clone(source);
    track.id = trackIds.get(source.id)!;
    if (source.parent) track.parent = trackIds.get(source.parent) ?? source.parent;
    if (track.mask && (trackIds.has(track.mask.by) || itemIds.has(track.mask.by))) track.mask.by = trackIds.get(track.mask.by) ?? itemIds.get(track.mask.by)!;
    if (track.parentLink && (itemIds.has(track.parentLink.id) || trackIds.has(track.parentLink.id))) {
      track.parentLink.id = itemIds.get(track.parentLink.id) ?? trackIds.get(track.parentLink.id)!;
    }
    if (source.id === clip.rootId) {
      track.name = `${sourceRoot.name} copy`;
      track.base ??= {};
      track.base.x = (track.base.x ?? 0) + 40;
      track.base.y = (track.base.y ?? 0) + 40;
      track.keys?.x?.forEach((key) => { key.v += 40; });
      track.keys?.y?.forEach((key) => { key.v += 40; });
    }
    return track;
  });
  const rootIndex = project.tracks.findIndex((track) => track.id === clip.rootId);
  project.tracks.splice(rootIndex < 0 ? project.tracks.length : rootIndex, 0, ...tracks);
  const items = clip.items.map((source) => {
    const item = clone(source);
    item.id = itemIds.get(source.id)!;
    item.name = `${source.name} copy`;
    item.trackId = trackIds.get(source.trackId) ?? source.trackId;
    remapItemRefs(item, itemIds, trackIds);
    return item;
  });
  project.items.push(...items);
  const transitions = clip.transitions.map((source) => ({
    ...clone(source),
    id: uid("transition"),
    trackId: trackIds.get(source.trackId) ?? source.trackId,
  }));
  project.transitions.push(...transitions);
  orderTracks(project);
  return trackIds.get(clip.rootId)!;
}

/** Paste the copied items or full group into the current project. */
export function pasteSelection() {
  const s = useStore.getState(), clip = selectionClip;
  if (!clip) { s.toast("Copy an item or group first (Ctrl+C)"); return false; }
  if (clip.projectId !== s.project.id) { s.toast("Items can only be pasted into the project they were copied from"); return false; }
  let newIds: string[] = [], groupId: string | null = null;
  try {
    s.edit((project) => {
      if (clip.kind === "items") newIds = pasteItems(project, clip.items).map((item) => item.id);
      else groupId = pasteGroup(project, clip);
    });
  } catch (error) {
    s.toast(`Couldn't paste: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
  if (groupId) {
    s.select(null);
    s.setUI({ selGroup: groupId, selTracks: [] });
    s.toast("Group pasted · Ctrl+Z to undo");
  } else if (newIds.length) {
    s.selectMany(newIds);
    s.toast(`${newIds.length === 1 ? "Item" : `${newIds.length} items`} pasted`);
  }
  return !!groupId || newIds.length > 0;
}

/** Duplicate the chosen items or selected group in place with a small canvas offset. */
export function duplicateSelection(ids?: string[]) {
  const s = useStore.getState();
  const gid = ids ? null : selectedGroupId(s.project);
  if (gid) return duplicateGroup(gid);
  const wanted = new Set(ids ?? selectedItemIds());
  const items = s.project.items.filter((item) => wanted.has(item.id));
  if (!items.length) return false;
  let newIds: string[] = [];
  s.edit((project) => { newIds = pasteItems(project, clone(items)).map((item) => item.id); });
  s.selectMany(newIds);
  s.toast(`${newIds.length === 1 ? "Item" : `${newIds.length} items`} duplicated`);
  return true;
}

/** Duplicate an entire group, including nested groups, tracks, items, and transitions. */
export function duplicateGroup(groupId?: string) {
  const s = useStore.getState();
  const id = groupId ?? selectedGroupId(s.project) ?? undefined;
  const root = id && s.project.tracks.find((track) => track.id === id && track.kind === "group");
  if (!root) { s.toast("Select a group first"); return false; }
  const tracks = groupTracksIn(s.project, root.id), trackIds = new Set(tracks.map((track) => track.id));
  const clip: Extract<SelectionClip, { kind: "group" }> = {
    projectId: s.project.id,
    kind: "group",
    rootId: root.id,
    tracks: clone(tracks),
    items: clone(s.project.items.filter((item) => trackIds.has(item.trackId))),
    transitions: clone(s.project.transitions.filter((transition) => trackIds.has(transition.trackId))),
  };
  let newGroupId: string | null = null;
  s.edit((project) => { newGroupId = pasteGroup(project, clip); });
  if (newGroupId) {
    s.select(null);
    s.setUI({ selGroup: newGroupId, selTracks: [] });
    s.toast("Group duplicated");
  }
  return !!newGroupId;
}

/** Lock the selected items (one or many) — or unlock them if they're all locked already. */
export function toggleLock(ids?: string[]): boolean {
  const s = useStore.getState();
  const sel = ids ?? (s.ui.multi.length ? s.ui.multi : s.selected ? [s.selected] : []);
  const its = s.project.items.filter((i) => sel.includes(i.id));
  if (!its.length) return false;
  const lock = !its.every((i) => i.locked);
  s.edit((p) => { for (const it of p.items) if (sel.includes(it.id)) { if (lock) it.locked = true; else delete it.locked; } });
  const n = its.length, what = n === 1 ? its[0].name : `${n} items`;
  s.toast(lock ? `${what} locked · can't be clicked on the canvas · unlock: select ${n === 1 ? "it" : "them"} on the timeline, then Ctrl+Shift+L` : `${what} unlocked`);
  return true;
}

/**
 * With several keyframes of an item picked (Ctrl-drag in the tracks, Shift-click diamonds), an edit from its
 * cards goes into every picked keyframe: run() is repeated with the playhead on each one. Returns false (and does
 * nothing) when none of that item's keyframes are picked.
 */
export function atPickedKeys(itemId: string, run: () => void, commit = true): boolean {
  const s = useStore.getState(), it = s.project.items.find((i) => i.id === itemId);
  const times = s.ui.keySel?.find((q) => q.itemId === itemId)?.times ?? [];
  if (!it || !times.length) return false;
  if (commit) s.checkpoint();
  const t0 = s.t;
  for (const lt of times) { useStore.setState({ t: it.start + lt }); run(); }
  useStore.setState({ t: t0 });
  return true;
}

/** A marker at the playhead (M). */
export function addMarker() {
  const s = useStore.getState(), id = "mk" + Math.random().toString(36).slice(2, 8);
  s.edit((p) => { (p.markers ??= []).push({ id, t: s.t, label: `Marker ${(p.markers?.length ?? 0) + 1}` }); p.markers!.sort((a, b) => a.t - b.t); });
  s.toast("Marker added · double-click (double-tap) it to rename");
}
/** The loop starts at the playhead (I). */
export function loopIn() {
  const s = useStore.getState();
  s.setUI({ loop: { a: s.t, b: Math.max(s.t + 0.1, s.ui.loop?.b ?? s.project.duration), on: true } });
  s.toast("Loop starts here (O sets the end, L turns it off)");
}
/** The loop ends at the playhead (O). */
export function loopOut() {
  const s = useStore.getState();
  s.setUI({ loop: { a: Math.min(s.ui.loop?.a ?? 0, s.t - 0.1), b: s.t, on: true } });
  s.toast("Loop ends here");
}
/** Group the selected items (or tracks) (Ctrl+G). */
export function groupSelection() {
  const s = useStore.getState(), sel = s.ui.selTracks;
  if (s.ui.multi.length > 1) {
    let g: string | null = null;
    const ids = s.ui.multi;
    s.edit((p) => { g = groupItems(p, ids); });
    if (g) { s.select(null); s.setUI({ selGroup: g }); s.toast(`${ids.length} items grouped`); }
    return;
  }
  let g: string | null = null; s.edit((p) => { g = groupTracks(p, sel); });
  if (g) { s.setUI({ selTracks: [g] }); s.toast("Tracks grouped"); } else s.toast("Select two or more items first");
}
/** Ungroup the selected group, or the group the selected item is in (Ctrl+Shift+G). */
export function ungroupSelection() {
  const s = useStore.getState(), sel = s.ui.selTracks;
  const item = s.project.items.find((i) => i.id === s.selected);
  const g = s.project.tracks.find((t) => t.id === s.ui.selGroup) ?? (item && groupOf(s.project, item)) ?? s.project.tracks.find((t) => sel.includes(t.id) && t.kind === "group");
  if (g) { s.edit((p) => ungroupTrack(p, g.id)); s.setUI({ selTracks: [], selGroup: null }); s.toast(`${g.name} ungrouped`); }
}
