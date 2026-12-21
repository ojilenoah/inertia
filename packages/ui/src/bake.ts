import { addTrack, dropEmptyTracks, groupChain, ITEM_PERSPECTIVE, itemHidden, itemState, itemsInGroup, lookAt, orderTracks, PROPS, trackLocked, uid } from "@moshion/engine";
import type { Item, Keyframe, Prop, Project, Track } from "@moshion/engine";
import { closeSession, prepare, renderFrame, type RenderViewport } from "./render";
import { useStore } from "./store";

const RENDERABLE = new Set(["shape", "rect", "ellipse", "star", "line", "image", "video", "text", "chart", "particles", "bento", "model"]);

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function groupsAbove(project: Project, groupId: string): Track[] {
  const groups: Track[] = [];
  let group = project.tracks.find((track) => track.id === groupId);
  while (group?.kind === "group") {
    groups.push(group);
    const parent = group.parent;
    group = parent ? project.tracks.find((track) => track.id === parent) : undefined;
  }
  return groups;
}

function transferGroupMotion(project: Project, item: Item, groupId: string) {
  const motionProject = structuredClone(project);
  const proxyTrackId = `${item.id}-motion`;
  motionProject.tracks.push({ id: proxyTrackId, name: "Bake motion", kind: "video", parent: groupId });
  const proxy = { ...item, trackId: proxyTrackId, keys: {} };
  const groups = groupChain(motionProject, proxy);
  const sample = (time: number) => itemState(motionProject, proxy, time);
  const startState = sample(item.start);
  for (const prop of PROPS) item.base[prop] = startState[prop];

  const groupKeyframes: Keyframe[] = [];
  for (const group of groups) for (const prop of PROPS) {
    const keys = group.keys?.[prop] ?? [];
    if (!keys.length) continue;
    groupKeyframes.push(...keys);
  }
  const activeKeyframes = groupKeyframes.filter((key) => key.t >= item.start && key.t < item.end);
  if (!activeKeyframes.length) return;
  const sourceProps = new Set<Prop>();
  for (const group of groups) for (const prop of PROPS) {
    if (group.keys?.[prop]?.some((key) => key.t >= item.start && key.t < item.end)) sourceProps.add(prop);
  }

  const outputProps = new Set<Prop>();
  if ([...sourceProps].some((prop) => prop !== "opacity")) {
    for (const prop of ["x", "y", "z"] as const) outputProps.add(prop);
  }
  if (["rx", "ry", "rz"].some((prop) => sourceProps.has(prop as Prop))) {
    for (const prop of ["rx", "ry", "rz"] as const) outputProps.add(prop);
  }
  if (sourceProps.has("scale")) outputProps.add("scale");
  if (sourceProps.has("opacity")) outputProps.add("opacity");

  const times: number[] = [];
  for (const time of activeKeyframes.map((key) => key.t).sort((a, b) => a - b)) {
    if (!times.length || Math.abs(time - times[times.length - 1]) > 1e-4) times.push(time);
  }

  const easingFor = (prop: Prop, time: number): Keyframe["ease"] => {
    const dependencies: Prop[] = prop === "opacity" ? ["opacity"]
      : prop === "scale" ? ["scale"]
      : prop === "rx" || prop === "ry" || prop === "rz" ? ["rx", "ry", "rz"]
      : ["x", "y", "z", "rx", "ry", "rz", "scale"];
    let active: Keyframe | undefined;
    for (const group of groups) for (const input of dependencies) {
      for (const key of group.keys?.[input] ?? []) {
        if (key.t <= time + 1e-4 && (!active || key.t > active.t)) active = key;
      }
    }
    return active?.ease ?? "ease";
  };
  for (const prop of outputProps) {
    item.keys[prop] = times.map((time) => ({
      t: time - item.start,
      v: sample(time)[prop],
      ease: easingFor(prop, time),
    }));
  }
}

function bakeViewport(project: Project, itemIds: ReadonlySet<string>, time: number): RenderViewport {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const item of project.items) {
    if (!itemIds.has(item.id)) continue;
    const state = itemState(project, item, time);
    const look = lookAt(item, time - item.start);
    const margin = Math.ceil(
      Math.max(item.w, item.h) * 0.35 + 80 +
      ((look.blur ?? 0) + (state.blur ?? 0)) * 3 +
      (look.extrude ?? 0) + (look.glow ?? 0) * 2 + (look.shadow ?? 0) * 3,
    );
    const halfWidth = item.w / 2 + margin, halfHeight = item.h / 2 + margin;
    for (const [u, v] of [[-halfWidth, -halfHeight], [halfWidth, -halfHeight], [halfWidth, halfHeight], [-halfWidth, halfHeight]]) {
      let x = u * state.scale, y = v * state.scale, z = 0;
      let c = Math.cos(state.rz * Math.PI / 180), s = Math.sin(state.rz * Math.PI / 180);
      [x, y] = [x * c - y * s, x * s + y * c];
      c = Math.cos(state.ry * Math.PI / 180); s = Math.sin(state.ry * Math.PI / 180);
      [x, z] = [x * c + z * s, -x * s + z * c];
      c = Math.cos(state.rx * Math.PI / 180); s = Math.sin(state.rx * Math.PI / 180);
      [y, z] = [y * c - z * s, y * s + z * c];
      const perspective = ITEM_PERSPECTIVE / Math.max(1, ITEM_PERSPECTIVE - state.z - z);
      const px = state.x + x * perspective, py = state.y + y * perspective;
      left = Math.min(left, px); top = Math.min(top, py);
      right = Math.max(right, px); bottom = Math.max(bottom, py);
    }
  }
  if (!Number.isFinite(left) || !Number.isFinite(top) || !Number.isFinite(right) || !Number.isFinite(bottom)) {
    throw new Error("Could not determine the selected items' render bounds");
  }
  const x = Math.floor(left), y = Math.floor(top);
  return { x, y, width: Math.max(1, Math.ceil(right) - x), height: Math.max(1, Math.ceil(bottom) - y) };
}

/** Rasterize the selected items at the playhead into one transparent, editable shape item. */
export async function mergeItemsIntoShape(itemIds: string[], groupId?: string) {
  const s = useStore.getState();
  const selectedIds = new Set(itemIds);
  const sourceItems = s.project.items.filter((item) => selectedIds.has(item.id) && RENDERABLE.has(item.kind));
  if (!sourceItems.length) {
    s.toast("Select visible items to merge into a shape");
    return;
  }
  if (sourceItems.length !== selectedIds.size) {
    s.toast("Audio, motion and camera items can't be merged into a shape");
    return;
  }
  const locked = sourceItems.some((item) => {
    return item.locked || trackLocked(s.project, item.trackId);
  });
  if (locked) {
    s.toast("Unlock the selected items before merging them");
    return;
  }
  const time = s.t;
  if (sourceItems.some((item) => {
    const state = itemState(s.project, item, time);
    return !state.visible || state.opacity <= 0 || itemHidden(s.project, item);
  })) {
    s.toast("Move the playhead where all selected items are visible, then merge");
    return;
  }
  const project = structuredClone(s.project);
  const sourceChains = sourceItems.map((item) => groupChain(project, item).map((group) => group.id));
  const motionGroupId = groupId ?? sourceChains[0]?.find((id) => sourceChains.every((chain) => chain.includes(id)));
  const motionGroups = motionGroupId ? groupsAbove(project, motionGroupId) : [];
  const motionGroupIds = new Set(motionGroups.map((group) => group.id));
  const renderProject = structuredClone(project);
  if (motionGroupIds.size) {
    for (const track of renderProject.tracks) if (motionGroupIds.has(track.id)) {
      delete track.keys;
      delete track.base;
      delete track.parentLink;
    }
  }
  const viewport = bakeViewport(renderProject, selectedIds, time);
  const canvas = document.createElement("canvas");
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  let session: Awaited<ReturnType<typeof prepare>> | undefined;
  try {
    session = await prepare(renderProject, viewport.width, viewport.height);
    session.transparent = true;
    const frameProject = { ...renderProject, backgrounds: [], effects: [], canvasFx: [] };
    await renderFrame(canvas, frameProject, time, session, false, false, true, false, selectedIds, false, viewport);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Could not read the rendered frame");
    const pixels = context.getImageData(0, 0, viewport.width, viewport.height).data;
    let left = viewport.width, top = viewport.height, right = -1, bottom = -1;
    for (let y = 0; y < viewport.height; y++) {
      for (let x = 0; x < viewport.width; x++) {
        if (pixels[(y * viewport.width + x) * 4 + 3] === 0) continue;
        left = Math.min(left, x); top = Math.min(top, y);
        right = Math.max(right, x); bottom = Math.max(bottom, y);
      }
    }
    if (right < left || bottom < top) throw new Error("The selected items aren't visible at the playhead");
    left = Math.max(0, left - 1); top = Math.max(0, top - 1);
    right = Math.min(viewport.width - 1, right + 1); bottom = Math.min(viewport.height - 1, bottom + 1);
    const crop = document.createElement("canvas");
    crop.width = right - left + 1; crop.height = bottom - top + 1;
    const cropContext = crop.getContext("2d");
    if (!cropContext) throw new Error("Could not create the merged shape image");
    cropContext.drawImage(canvas, left, top, crop.width, crop.height, 0, 0, crop.width, crop.height);
    const fill = `url("${crop.toDataURL("image/png")}")`;
    if (useStore.getState().project !== s.project) {
      s.toast("The project changed while merging; select the items and try again");
      return;
    }
    const id = uid("item");
    const rootOf = (trackId: string) => {
      let root = trackId;
      while (true) {
        const parent = s.project.tracks.find((track) => track.id === root)?.parent;
        if (!parent) return root;
        root = parent;
      }
    };
    const roots = [...new Set(sourceItems.map((item) => rootOf(item.trackId)))];
    const rootTrackId = motionGroupId ? rootOf(motionGroupId) : roots.sort((a, b) =>
      s.project.tracks.findIndex((track) => track.id === a) - s.project.tracks.findIndex((track) => track.id === b),
    )[0];
    const start = Math.min(...sourceItems.map((item) => item.start));
    const end = Math.max(...sourceItems.map((item) => item.end));
    const merged: Item = {
      id,
      name: "Merged shape",
      kind: "shape",
      trackId: "",
      start,
      end,
      w: crop.width,
      h: crop.height,
      fill,
      tint: "--teal",
      base: {
        x: viewport.x + left + crop.width / 2,
        y: viewport.y + top + crop.height / 2,
        z: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        scale: 1,
        opacity: 1,
      },
      keys: {},
      shape: { type: "rect" },
      fit: "contain",
      baked: true,
    };
    if (motionGroupId) {
      transferGroupMotion(s.project, merged, motionGroupId);
    }
    const removedIds = new Set(sourceItems.map((item) => item.id));
    s.edit((p) => {
      const trackId = addTrack(p, "video");
      merged.trackId = trackId;
      const newTrack = p.tracks.find((track) => track.id === trackId)!;
      p.tracks = p.tracks.filter((track) => track.id !== trackId);
      const index = rootTrackId ? p.tracks.findIndex((track) => track.id === rootTrackId) : -1;
      p.tracks.splice(index < 0 ? 0 : index, 0, newTrack);
      p.items = p.items.filter((item) => !removedIds.has(item.id));
      p.items.push(merged);
      const oldTrackIds = new Set(p.tracks.map((track) => track.id));
      dropEmptyTracks(p);
      const removedTrackIds = new Set([...oldTrackIds].filter((trackId) => !p.tracks.some((track) => track.id === trackId)));
      const removedSources = new Set([...removedIds, ...removedTrackIds]);
      p.transitions = p.transitions.filter((transition) => !removedTrackIds.has(transition.trackId));
      for (const item of p.items) {
        if (item.id === id) continue;
        if (item.mask && removedSources.has(item.mask.by)) item.mask.by = id;
        if (item.parentLink && removedSources.has(item.parentLink.id)) delete item.parentLink;
        if (item.onPath && removedSources.has(item.onPath)) delete item.onPath;
        if (item.follow && removedSources.has(item.follow.motionId)) delete item.follow;
        if (item.links) item.links = item.links.filter((link) => !removedSources.has(link.src));
      }
      for (const track of p.tracks) {
        if (track.mask && removedSources.has(track.mask.by)) track.mask.by = id;
        if (track.parentLink && removedSources.has(track.parentLink.id)) delete track.parentLink;
      }
      orderTracks(p);
    });
    s.select(id);
    s.toast(motionGroupId
      ? "Merged into one shape with group motion keyframes · Ctrl+Z to undo"
      : "Merged the current appearance into one shape · Ctrl+Z to undo");
  } catch (error) {
    s.toast(`Couldn't merge the selected items: ${message(error)}`);
  } finally {
    if (session) await closeSession(session);
  }
}

export function mergeGroupIntoShape(groupId: string) {
  const s = useStore.getState();
  const group = s.project.tracks.find((track) => track.id === groupId && track.kind === "group");
  if (!group) return;
  const items = itemsInGroup(s.project, groupId).filter((item) => RENDERABLE.has(item.kind));
  if (!items.length) {
    s.toast("This group has no visible items to merge");
    return;
  }
  void mergeItemsIntoShape(items.map((item) => item.id), groupId);
}
