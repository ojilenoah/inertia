import { addTrack, dropEmptyTracks, itemHidden, itemState, itemsInGroup, orderTracks, trackLocked, uid } from "@moshion/engine";
import type { Item } from "@moshion/engine";
import { closeSession, prepare, renderFrame } from "./render";
import { useStore } from "./store";

const RENDERABLE = new Set(["shape", "rect", "ellipse", "star", "line", "image", "video", "text", "chart", "particles", "bento", "model"]);

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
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
  const width = project.width, height = project.height;
  const renderProject = structuredClone(project);
  if (groupId) {
    const carriedGroups = new Set([groupId]);
    let parent = project.tracks.find((track) => track.id === groupId)?.parent;
    while (parent && !carriedGroups.has(parent)) {
      carriedGroups.add(parent);
      parent = project.tracks.find((track) => track.id === parent)?.parent;
    }
    for (const track of renderProject.tracks) if (carriedGroups.has(track.id)) {
      delete track.keys;
      delete track.base;
      delete track.mask;
      delete track.fx;
      delete track.blend;
      delete track.parentLink;
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  let session: Awaited<ReturnType<typeof prepare>> | undefined;
  try {
    session = await prepare(renderProject, width, height);
    session.transparent = true;
    const frameProject = { ...renderProject, backgrounds: [], effects: [], canvasFx: [] };
    await renderFrame(canvas, frameProject, time, session, false, false, true, false, selectedIds, false);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Could not read the rendered frame");
    const pixels = context.getImageData(0, 0, width, height).data;
    let left = width, top = height, right = -1, bottom = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (pixels[(y * width + x) * 4 + 3] === 0) continue;
        left = Math.min(left, x); top = Math.min(top, y);
        right = Math.max(right, x); bottom = Math.max(bottom, y);
      }
    }
    if (right < left || bottom < top) throw new Error("The selected items aren't visible at the playhead");
    left = Math.max(0, left - 1); top = Math.max(0, top - 1);
    right = Math.min(width - 1, right + 1); bottom = Math.min(height - 1, bottom + 1);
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
    const rootTrackId = groupId ? rootOf(groupId) : roots.sort((a, b) =>
      s.project.tracks.findIndex((track) => track.id === a) - s.project.tracks.findIndex((track) => track.id === b),
    )[0];
    const merged: Item = {
      id,
      name: "Merged shape",
      kind: "shape",
      trackId: "",
      start: Math.min(...sourceItems.map((item) => item.start)),
      end: Math.max(...sourceItems.map((item) => item.end)),
      w: crop.width,
      h: crop.height,
      fill,
      tint: "--teal",
      base: {
        x: left + crop.width / 2,
        y: top + crop.height / 2,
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
    const removedIds = new Set(sourceItems.map((item) => item.id));
    s.edit((p) => {
      const trackId = addTrack(p, "video");
      merged.trackId = trackId;
      const newTrack = p.tracks.find((track) => track.id === trackId)!;
      p.tracks = p.tracks.filter((track) => track.id !== trackId);
      if (groupId) newTrack.parent = groupId;
      const index = groupId
        ? p.tracks.findIndex((track) => track.id === groupId) + 1
        : rootTrackId ? p.tracks.findIndex((track) => track.id === rootTrackId) : -1;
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
    s.toast(groupId
      ? "Merged into one shape · group motion retained · Ctrl+Z to undo"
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
