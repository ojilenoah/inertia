import { useEffect, useState } from "react";
import type { Asset, Item, Project } from "@moshion/engine";
import { mediaTime, placeItem, uid, volumeAt } from "@moshion/engine";
import { useStore } from "./store";
import { readImage } from "./persist";
import { readMedia, writeMedia } from "./disk";
import { audioBufferToWav, decodeAudioBlob, isRawAac } from "./audiodecode";

/* ---------------- big media (video, audio) lives in IndexedDB; images stay inline ---------------- */
const DB = "moshion-media", STORE = "blobs";
function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function putBlob(id: string, b: Blob) {
  const d = await db();
  await new Promise<void>((res, rej) => { const tx = d.transaction(STORE, "readwrite"); tx.objectStore(STORE).put(b, id); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
}
async function getBlob(id: string): Promise<Blob | null> {
  const d = await db();
  return new Promise((res) => { const r = d.transaction(STORE).objectStore(STORE).get(id); r.onsuccess = () => res((r.result as Blob) ?? null); r.onerror = () => res(null); });
}

const urls = new Map<string, string>();
const loading = new Map<string, Promise<string | null>>();
function load(id: string): Promise<string | null> {
  if (urls.has(id)) return Promise.resolve(urls.get(id)!);
  if (!loading.has(id)) loading.set(id, getBlob(id).then(async (b) => {
    if (!b) return null;
    let playable = b;
    if (isRawAac(b)) {
      try {
        playable = audioBufferToWav(await decodeAudioBlob(b, new OfflineAudioContext(1, 1, 44100)));
      } catch (error) {
        useStore.getState().toast(`Couldn't decode AAC audio: ${error instanceof Error ? error.message : "unknown error"}`);
        return null;
      }
    }
    const u = URL.createObjectURL(playable);
    urls.set(id, u);
    return u;
  }).catch(() => null));
  return loading.get(id)!;
}

/** Playable URL for a video/audio asset (loads it from local storage the first time). */
export function useMediaURL(id: string | undefined): string | undefined {
  const [u, setU] = useState(() => (id ? urls.get(id) : undefined));
  useEffect(() => {
    if (!id) return;
    if (urls.has(id)) { setU(urls.get(id)); return; }
    let live = true;
    load(id).then((x) => { if (live && x) setU(x); });
    return () => { live = false; };
  }, [id]);
  return u;
}

function meta(url: string, kind: "video" | "audio"): Promise<{ dur: number; w?: number; h?: number }> {
  return new Promise((res) => {
    const el = document.createElement(kind);
    el.preload = "metadata";
    const finish = (result: { dur: number; w?: number; h?: number }) => {
      el.onloadedmetadata = null;
      el.onerror = null;
      el.removeAttribute("src");
      el.load();
      res(result);
    };
    el.onloadedmetadata = () => finish({ dur: isFinite(el.duration) ? el.duration : 5, w: (el as HTMLVideoElement).videoWidth, h: (el as HTMLVideoElement).videoHeight });
    el.onerror = () => finish({ dur: 5 });
    el.src = url;
  });
}

/** Read a video's dimensions without adding it to the project's Media. */
export async function videoDimensions(file: File): Promise<{ w: number; h: number; dur: number }> {
  const url = URL.createObjectURL(file);
  try {
    const m = await meta(url, "video");
    if (!m.w || !m.h) throw new Error("Video dimensions unavailable");
    return { w: m.w, h: m.h, dur: m.dur };
  } finally {
    URL.revokeObjectURL(url);
  }
}
function imgSize(url: string): Promise<{ w: number; h: number }> {
  return new Promise((res) => { const i = new Image(); i.onload = () => res({ w: i.width, h: i.height }); i.onerror = () => res({ w: 800, h: 800 }); i.src = url; });
}

/** Add files to the project's media. Returns the new assets. */
export async function importFiles(files: File[]): Promise<Asset[]> {
  const out: Asset[] = [];
  const failures: string[] = [];
  for (const f of files) {
    const id = uid("asset");
    if (f.type.startsWith("image/")) {
      const url = await readImage(f);
      const { w, h } = await imgSize(url);
      out.push({ id, name: f.name, kind: "image", url, w, h });
    } else {
      const aac = /\.(aac|m4a)$/i.test(f.name);
      const audio = f.type.startsWith("audio/") || aac;
      const video = !audio && f.type.startsWith("video/");
      if (!audio && !video) continue;
      const kind = video ? "video" : "audio";
      const rawAac = audio && (/\.aac$/i.test(f.name) || isRawAac(f));
      const stored = rawAac && !isRawAac(f) ? f.slice(0, f.size, "audio/aac") : f;
      let playable = stored, dur: number, w: number | undefined, h: number | undefined;
      if (rawAac) {
        try {
          const decoded = await decodeAudioBlob(stored, new OfflineAudioContext(1, 1, 44100));
          playable = audioBufferToWav(decoded);
          dur = decoded.duration;
        } catch (error) {
          failures.push(`${f.name}: ${error instanceof Error ? error.message : "unknown error"}`);
          continue;
        }
      } else {
        const u = URL.createObjectURL(stored);
        let m: { dur: number; w?: number; h?: number };
        try { m = await meta(u, kind); }
        finally { URL.revokeObjectURL(u); }
        dur = m.dur; w = m.w; h = m.h;
      }
      await putBlob(id, stored);
      writeMedia(id, stored).catch(() => {}); // also keep a copy next to the project files
      urls.set(id, URL.createObjectURL(playable));
      out.push({ id, name: f.name, kind, dur, w, h });
    }
  }
  if (out.length) useStore.getState().edit((p) => { (p.assets ??= []).push(...out); });
  const skipped = files.length - out.length;
  const unsupported = skipped - failures.length;
  const failureMessage = failures.length ? ` · Couldn't decode ${failures.join("; ")}` : "";
  useStore.getState().toast(out.length
    ? `${out.length} added to Media${unsupported ? ` · ${unsupported} not supported` : ""}${failureMessage}`
    : failures.length ? `Couldn't import ${failures.join("; ")}` : "Only images, videos and audio can be imported");
  return out;
}

export function pickMedia(options: { multiple?: boolean; visualOnly?: boolean; videoOnly?: boolean; all?: boolean } = {}): Promise<File[]> {
  return new Promise((res) => {
    const inp = document.createElement("input");
    // Android's picker only uses the first type in a list (images only): there it lists every file; others are skipped on import
    inp.type = "file";
    inp.multiple = options.multiple ?? true;
    inp.accept = /Android/i.test(navigator.userAgent) ? "*/*" : options.all ? "image/*,video/*,audio/*,.aac,.m4a,.fbx,.gltf,.glb,.bin,.tga,.dds" : options.videoOnly ? "video/*" : options.visualOnly ? "image/*,video/*" : "image/*,video/*,audio/*,.aac,.m4a";
    inp.onchange = () => res([...(inp.files ?? [])]);
    inp.click();
  });
}

/** Put an asset in the scene at time `at` (and, for pictures, at canvas point `pos`). */
export function placeAsset(a: Asset, at?: number, pos?: { x: number; y: number }) {
  const { project, t, edit, select, toast } = useStore.getState();
  useStore.getState().setUI({ timelinePreserve: true });
  const id = uid("item");
  const auto = project.autoLength !== false;
  const start = Math.max(0, auto ? (project.items.length ? Math.min(at ?? t, project.duration) : 0) : Math.min(at ?? t, project.duration - 0.1));
  const len = a.kind === "image" ? 3 : Math.max(0.1, a.dur ?? 5);
  const end = start + len;
  const audio = a.kind === "audio";
  edit((p: Project) => {
    if (!auto) p.duration = Math.max(p.duration, end);
    const kind = audio ? "audio" : "video";
    const { trackId, lane } = placeItem(p, kind, start, end, useStore.getState().project.items.find((q) => q.id === useStore.getState().selected)?.trackId, () => uid(audio ? "A" : "V"));
    const s = a.w && a.h ? Math.min(p.width / a.w, p.height / a.h, a.kind === "image" ? 800 / Math.max(a.w, a.h) : Infinity) : 1;
    const it: Item = {
      id, name: a.name.replace(/\.[^.]+$/, ""), kind: audio ? "audio" : a.kind === "video" ? "video" : "image", trackId, lane, start, end,
      w: Math.round((a.w ?? 400) * s), h: Math.round((a.h ?? 300) * s),
      fill: a.kind === "image" ? `url("${a.url}")` : "#000", tint: audio ? "--green" : "--teal", radius: 0, keys: {},
      base: { x: pos?.x ?? p.width / 2, y: pos?.y ?? p.height / 2, z: 0, rx: 0, ry: 0, rz: 0, scale: 1, opacity: 1 },
      src: a.kind === "image" ? undefined : a.id,
    };
    p.items.push(it);
  });
  if (!audio) select(id);
  useStore.getState().setUI({ timelinePreserve: false });
  toast(`${a.name} added`);
}

/**
 * Keep a <video>/<audio> element in step with the playhead. `exact`: the video engine draws the paused frame
 * (and plays it backwards), so while paused the element only catches up once the playhead rests, ready to play.
 */
export function useMediaSync(ref: React.RefObject<HTMLMediaElement | null>, item: Item, url: string | undefined, exact = false, timeOverride?: number) {
  const playhead = useStore((s) => s.t);
  const t = timeOverride ?? playhead;
  const playing = useStore((s) => s.playing);
  const muted = useStore((s) => { const tr = s.project.tracks.find((x) => x.id === item.trackId); return !!tr?.muted; });
  const vol = useStore((s) => volumeAt(s.project, item, s.t));
  useEffect(() => {
    const el = ref.current;
    if (!el || !url) return;
    const local = mediaTime(item, t - item.start, el.duration || undefined);
    const inside = t >= item.start && t < item.end;
    el.muted = muted;
    el.volume = Math.min(1, vol);
    el.playbackRate = Math.min(16, Math.max(0.0625, item.speed ?? 1));
    // backwards can't play natively: it's stepped frame by frame
    if (playing && inside && !item.reverse) {
      if (el.paused) el.play().catch(() => {});
      if (Math.abs(el.currentTime - local) > 0.3) el.currentTime = local;
    } else {
      if (!el.paused) el.pause();
      if (Math.abs(el.currentTime - local) <= 0.02) return;
      if (!exact) { el.currentTime = local; return; }
      const id = setTimeout(() => { el.currentTime = local; }, 250); // not while scrubbing: the engine shows those frames
      return () => clearTimeout(id);
    }
  }, [t, playing, muted, vol, url, item.start, item.end, item.mediaOffset, item.speed, item.reverse, exact]);
}

/** The stored file for a video/audio asset (for export). */
export function mediaBlob(id: string): Promise<Blob | null> { return getBlob(id).catch(() => null); }

/** Put a file back into local media storage (when a project is loaded from disk). */
export function putMediaBlob(id: string, b: Blob) { return putBlob(id, b); }

/** Store and read custom fonts in the same persistent media store as video and audio. */
export async function saveFontBlob(id: string, blob: Blob) {
  await putBlob(id, blob);
  await writeMedia(id, blob);
}
export async function loadFontBlob(id: string, mime: string): Promise<Blob | null> {
  const local = await mediaBlob(id);
  if (local) return local;
  const saved = await readMedia(id, mime);
  if (saved) await putBlob(id, saved);
  return saved;
}
