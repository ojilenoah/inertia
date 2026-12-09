import { useEffect, useLayoutEffect, useRef } from "react";
import type { Background, Item, ItemSceneLook, Project, SceneEffect } from "@moshion/engine";
import { activeBackground, backgroundCSS, bgVideoTime, fxOpt, hexA } from "@moshion/engine";
import { useMediaURL } from "./media";
import { ExactFrame, useVideoSource } from "./videoview";
import { useStore } from "./store";

/** Deterministic pseudo-random in [0,1) from an integer seed, so every frame looks the same on replay and export. */
const rnd = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

export function activeLooks(project: Project, t: number) {
  const on = (k: SceneEffect["kind"]) => project.effects.find((f) => f.kind === k && t >= f.start && t < f.end);
  return { camcorder: on("camcorder"), glitch: on("glitch"), film: on("film"), chroma: on("chroma") };
}

/** The animated background layer (bottom of the canvas). */
export function BackgroundLayer({ project, t }: { project: Project; t: number }) {
  const bg = activeBackground(project, t);
  if (!bg) return null;
  const css = backgroundCSS(bg, t);
  return (
    <>
      <div className="bglayer" style={{ background: css.background, filter: css.filter, inset: css.filter ? -80 : 0, clipPath: css.filter ? "inset(80px)" : undefined }} />
      {bg.kind === "video" && bg.src && <BgVideo bg={bg} t={t} />}
    </>
  );
}

/** A video background, kept in step with the playhead. */
function BgVideo({ bg, t }: { bg: Background; t: number }) {
  const url = useMediaURL(bg.src);
  const ref = useRef<HTMLVideoElement>(null);
  const playing = useStore((s) => s.playing);
  // paused or scrubbing: the video engine's exact frame (the element only catches up once the playhead rests)
  const src = useVideoSource(bg.src);
  useEffect(() => {
    const el = ref.current;
    if (!el || !url) return;
    const want = bgVideoTime(bg, t, el.duration || bg.mediaDur);
    if (playing) { if (el.paused) el.play().catch(() => {}); if (Math.abs(el.currentTime - want) > 0.3) el.currentTime = want; return; }
    if (!el.paused) el.pause();
    if (Math.abs(el.currentTime - want) <= 0.02) return;
    if (!src) { el.currentTime = want; return; }
    const id = setTimeout(() => { el.currentTime = want; }, 250);
    return () => clearTimeout(id);
  }, [t, playing, url, bg.start, bg.once, src]);
  if (!url) return null;
  return <>
    <video ref={ref} className="bgvideo" src={url} muted playsInline loop={!bg.once} preload="auto" />
    {src && <ExactFrame src={src} className="bgvideo" time={bgVideoTime(bg, t, src.dur || bg.mediaDur)} active={!playing} />}
  </>;
}

/** Filter + jitter applied to everything on the canvas by the active looks. */
export function looksTransform(project: Project, t: number): { filter?: string; transform?: string } {
  const L = activeLooks(project, t);
  const f: string[] = [];
  let tr: string | undefined;
  if (L.film) {
    const a = L.film.amount, flick = (rnd(Math.floor(t * 24)) - 0.5) * 0.08 * a;
    f.push(`sepia(${0.45 * a}) contrast(${1 + 0.12 * a}) brightness(${1 + flick})`);
  }
  if (L.chroma) {
    const o = Math.max(1, L.chroma.amount * 10);
    f.push(`drop-shadow(${o}px 0 0 rgba(255,0,60,.55)) drop-shadow(${-o}px 0 0 rgba(0,200,255,.55))`);
  }
  if (L.glitch) {
    const fr = Math.floor(t * 15);
    if (rnd(fr) < 0.35 + 0.4 * L.glitch.amount) {
      tr = `translate(${(rnd(fr + 7) - 0.5) * 40 * L.glitch.amount}px, ${(rnd(fr + 3) - 0.5) * 8}px)`;
      f.push(`hue-rotate(${(rnd(fr + 11) - 0.5) * 90 * L.glitch.amount}deg)`);
    }
  }
  if (L.camcorder) f.push(`saturate(${1 - 0.15 * L.camcorder.amount}) contrast(1.05)`);
  return { filter: f.length ? f.join(" ") : undefined, transform: tr };
}

export interface MediaLookTarget {
  itemId: string;
  w: number;
  h: number;
  mode: "editor" | "render";
  scale?: number;
  canvasW?: number;
  canvasH?: number;
}

const FISHEYE_DEFS_ID = "moshion-media-fisheye-defs";
const fisheyeMaps = new Map<string, string>();
const svgNS = "http://www.w3.org/2000/svg";
const FISHEYE_ANGLE = 1.1;

function fisheyeFilterId(target: MediaLookTarget, look: ItemSceneLook) {
  const clean = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, "-");
  return `media-fisheye-${target.mode}-${clean(target.itemId)}-${clean(look.id)}`;
}

function fisheyeMapDataUrl(canvasW: number, canvasH: number, x: number, y: number, itemW: number, itemH: number) {
  const size = 128;
  const ratios = [x / canvasW, y / canvasH, itemW / canvasW, itemH / canvasH, itemW / Math.max(itemW, itemH), itemH / Math.max(itemW, itemH)];
  const key = ratios.map((value) => value.toFixed(4)).join(":");
  const cached = fisheyeMaps.get(key);
  if (cached) return cached;

  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not create the fisheye displacement map.");
  const image = ctx.createImageData(size, size);
  const maxDim = Math.max(itemW, itemH);
  const tanAngle = Math.tan(FISHEYE_ANGLE);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const outputX = ((px + 0.5) / size) * canvasW;
      const outputY = ((py + 0.5) / size) * canvasH;
      const offset = (py * size + px) * 4;
      let red = 128, green = 128;
      if (outputX >= x && outputX <= x + itemW && outputY >= y && outputY <= y + itemH) {
        const nx = ((outputX - x) / itemW) * 2 - 1;
        const ny = ((outputY - y) / itemH) * 2 - 1;
        const radius = Math.hypot(nx, ny) / Math.SQRT2;
        const warpedRadius = Math.tan(radius * FISHEYE_ANGLE) / tanAngle;
        const ratio = radius > 1e-6 ? warpedRadius / radius : 1;
        red = 128 + (nx * ratio - nx) * (itemW / 2 / maxDim) * 255;
        green = 128 + (ny * ratio - ny) * (itemH / 2 / maxDim) * 255;
      }
      image.data[offset] = Math.max(0, Math.min(255, red));
      image.data[offset + 1] = Math.max(0, Math.min(255, green));
      image.data[offset + 2] = 128;
      image.data[offset + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const url = canvas.toDataURL("image/png");
  if (fisheyeMaps.size >= 64) fisheyeMaps.delete(fisheyeMaps.keys().next().value!);
  fisheyeMaps.set(key, url);
  return url;
}

/** Create the displacement filter once per item/look and update its intensity as the slider changes. */
export function ensureMediaFisheyeFilters(looks: ItemSceneLook[] | undefined, target: MediaLookTarget) {
  const scale = target.scale ?? 1;
  const canvasW = target.canvasW ?? target.w * scale;
  const canvasH = target.canvasH ?? target.h * scale;
  const itemW = target.w * scale;
  const itemH = target.h * scale;
  const x = (canvasW - itemW) / 2;
  const y = (canvasH - itemH) / 2;
  let root = document.getElementById(FISHEYE_DEFS_ID) as SVGSVGElement | null;
  if (!root) {
    root = document.createElementNS(svgNS, "svg");
    root.id = FISHEYE_DEFS_ID;
    root.setAttribute("aria-hidden", "true");
    root.setAttribute("width", "0");
    root.setAttribute("height", "0");
    root.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;pointer-events:none";
    document.body.appendChild(root);
  }
  for (const look of looks ?? []) {
    if (look.kind !== "fisheye" || look.amount <= 0) continue;
    const id = fisheyeFilterId(target, look);
    let filter = document.getElementById(id) as SVGFilterElement | null;
    if (!filter) {
      filter = document.createElementNS(svgNS, "filter");
      filter.id = id;
      root.appendChild(filter);
    }
    filter.setAttribute("filterUnits", "userSpaceOnUse");
    filter.setAttribute("primitiveUnits", "userSpaceOnUse");
    filter.setAttribute("x", "0");
    filter.setAttribute("y", "0");
    filter.setAttribute("width", String(canvasW));
    filter.setAttribute("height", String(canvasH));
    filter.setAttribute("color-interpolation-filters", "sRGB");

    const map = document.createElementNS(svgNS, "feImage");
    map.setAttribute("href", fisheyeMapDataUrl(canvasW, canvasH, x, y, itemW, itemH));
    map.setAttribute("x", "0");
    map.setAttribute("y", "0");
    map.setAttribute("width", String(canvasW));
    map.setAttribute("height", String(canvasH));
    map.setAttribute("preserveAspectRatio", "none");
    map.setAttribute("result", "displacement");

    const displacement = document.createElementNS(svgNS, "feDisplacementMap");
    displacement.setAttribute("in", "SourceGraphic");
    displacement.setAttribute("in2", "displacement");
    displacement.setAttribute("scale", String(Math.max(itemW, itemH) * Math.max(0, Math.min(1, look.amount))));
    displacement.setAttribute("xChannelSelector", "R");
    displacement.setAttribute("yChannelSelector", "G");
    filter.replaceChildren(map, displacement);
  }
}

/** CSS filters for canvas-style looks applied to one image or video, in item-local time. */
export function mediaLooksFilter(looks: ItemSceneLook[] | undefined, local: number, target: MediaLookTarget): string | undefined {
  const f: string[] = [];
  for (const look of looks ?? []) {
    const a = Math.max(0, Math.min(1, look.amount));
    if (!a) continue;
    if (look.kind === "film") {
      const flick = (rnd(Math.floor(local * 24)) - 0.5) * 0.08 * a;
      f.push(`sepia(${0.45 * a}) contrast(${1 + 0.12 * a}) brightness(${1 + flick})`);
    } else if (look.kind === "chroma") {
      const o = Math.max(1, a * 10);
      f.push(`drop-shadow(${o}px 0 0 rgba(255,0,60,.55)) drop-shadow(${-o}px 0 0 rgba(0,200,255,.55))`);
    } else if (look.kind === "glitch") {
      const fr = Math.floor(local * 15);
      if (rnd(fr) < 0.35 + 0.4 * a) f.push(`hue-rotate(${(rnd(fr + 11) - 0.5) * 90 * a}deg)`);
    } else if (look.kind === "camcorder") {
      f.push(`saturate(${1 - 0.15 * a}) contrast(1.05)`);
    } else if (look.kind === "grayscale") {
      f.push(`saturate(${1 - a})`);
    } else if (look.kind === "fisheye") {
      f.push(`url(#${fisheyeFilterId(target, look)})`);
    } else if (look.kind === "lensBlur") {
      f.push(`blur(${fxOpt<number>(look, "blur") * a}px)`);
    }
  }
  return f.length ? f.join(" ") : undefined;
}

/** Canvas look overlays clipped to an image/video face. */
export function MediaLookOverlays({ item, local, showOverlays = true }: { item: Item; local: number; showOverlays?: boolean }) {
  const looks = item.mediaLooks ?? [];
  const target: MediaLookTarget = { itemId: item.id, w: item.w, h: item.h, mode: "editor" };
  useLayoutEffect(() => { ensureMediaFisheyeFilters(looks, target); }, [item.id, item.w, item.h, looks]);
  return <>{showOverlays && looks.map((look) => {
    const a = Math.max(0, Math.min(1, look.amount));
    if (!a || look.kind === "lensBlur" || look.kind === "chroma" || look.kind === "fisheye" || look.kind === "grayscale") return null;
    if (look.kind === "grain") {
      const speed = fxOpt<number>(look, "speed");
      return <div key={look.id} className="fx grain" style={{ opacity: a, backgroundSize: `${870 * fxOpt<number>(look, "size")}px`, animation: speed > 0 ? `mo-grain ${6 / speed}s steps(1) infinite` : "none" }} />;
    }
    if (look.kind === "vhs") {
      const spacing = fxOpt<number>(look, "spacing"), thickness = Math.min(fxOpt<number>(look, "thickness"), spacing);
      const color = hexA(fxOpt<string>(look, "color"), fxOpt<number>(look, "darkness"));
      return <div key={look.id} className="fx" style={{
        opacity: Math.min(1, a * 1.5),
        backgroundImage: `repeating-linear-gradient(${fxOpt<number>(look, "angle")}deg, ${color} 0 ${thickness}px, transparent ${thickness}px ${spacing}px)`,
        backgroundPosition: `0 ${(local * fxOpt<number>(look, "scroll")) % spacing}px`,
      }} />;
    }
    if (look.kind === "vignette") {
      return <div key={look.id} className="fx" style={{
        opacity: Math.min(1, a * 1.5),
        backgroundImage: `radial-gradient(ellipse at center, transparent ${fxOpt<number>(look, "size")}%, ${hexA(fxOpt<string>(look, "color"), fxOpt<number>(look, "darkness"))} 100%)`,
      }} />;
    }
    if (look.kind === "camcorder") {
      const u = Math.min(item.w, item.h), pad = "5%", len = "10%", line = `${Math.max(1, u * 0.005)}px solid #fff`;
      const corner = (key: string, left?: string, right?: string, top?: string, bottom?: string) =>
        <i key={key} style={{ position: "absolute", left, right, top, bottom, width: len, height: len, borderLeft: left ? line : undefined, borderRight: right ? line : undefined, borderTop: top ? line : undefined, borderBottom: bottom ? line : undefined }} />;
      const fs = `${Math.max(8, u * 0.035)}px`;
      return <div key={look.id} className="lookov" style={{ opacity: Math.min(1, a * 1.4), color: "#fff", font: `600 ${fs} var(--mono)`, textShadow: "0 0 6px rgba(0,0,0,.6)" }}>
        {corner("tl", pad, undefined, pad, undefined)}{corner("tr", undefined, pad, pad, undefined)}
        {corner("bl", pad, undefined, undefined, pad)}{corner("br", undefined, pad, undefined, pad)}
        <span style={{ position: "absolute", left: pad, top: pad, display: "flex", alignItems: "center", gap: 5 }}>
          <i style={{ width: "0.55em", height: "0.55em", borderRadius: "50%", background: Math.floor(local * 2) % 2 ? "#ff7777" : "#ff2d2d" }} />REC
        </span>
        <span style={{ position: "absolute", right: pad, bottom: pad }}>{`00:${String(Math.floor(local / 60)).padStart(2, "0")}:${String(Math.floor(local) % 60).padStart(2, "0")}`}</span>
      </div>;
    }
    if (look.kind === "glitch") {
      const fr = Math.floor(local * 15);
      if (rnd(fr + 5) >= 0.3 + 0.5 * a) return null;
      const bars = Array.from({ length: 2 + Math.floor(rnd(fr + 9) * 4 * a) }, (_, i) =>
        <i key={i} style={{
          position: "absolute", left: 0, right: 0, top: `${rnd(fr * 3 + i) * 100}%`, height: `${1 + rnd(fr * 5 + i) * 6 * a}%`,
          background: ["rgba(255,0,80,.55)", "rgba(0,220,255,.55)", "rgba(255,255,255,.5)"][i % 3], mixBlendMode: "difference",
          transform: `translateX(${(rnd(fr + i * 13) - 0.5) * 30}%)`,
        }} />);
      return <div key={look.id} className="lookov">{bars}</div>;
    }
    if (look.kind === "film") {
      const fr = Math.floor(local * 24), u = Math.min(item.w, item.h) / 1080;
      const specks = Array.from({ length: Math.round(6 * a) + 2 }, (_, i) =>
        <i key={i} style={{ position: "absolute", left: `${rnd(fr * 7 + i) * 100}%`, top: `${rnd(fr * 11 + i) * 100}%`, width: (1 + rnd(fr + i) * 3) * u, height: (1 + rnd(fr * 2 + i) * 3) * u, borderRadius: "50%", background: "rgba(20,15,10,.6)" }} />);
      return <div key={look.id} className="lookov" style={{ background: `radial-gradient(ellipse at center, transparent 55%, rgba(40,25,10,${0.45 * a}) 100%)` }}>
        {specks}
        {rnd(fr + 1) < 0.4 * a && <i style={{ position: "absolute", top: 0, bottom: 0, left: `${rnd(fr + 4) * 100}%`, width: 2, background: "rgba(255,255,255,.35)" }} />}
      </div>;
    }
    return null;
  })}</>;
}

/** Overlays drawn on top of the canvas in project pixels: camcorder HUD, glitch bars, film dust. */
export function LookOverlays({ project, t }: { project: Project; t: number }) {
  const L = activeLooks(project, t);
  const W = project.width, H = project.height, u = Math.min(W, H) / 1080;
  const out: React.ReactElement[] = [];
  if (L.camcorder) {
    const a = L.camcorder.amount, pad = 70 * u, fs = 44 * u;
    const tc = (() => { const f = Math.floor(t * 30) % 30, s = Math.floor(t) % 60, m = Math.floor(t / 60); return `00:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}:${String(f).padStart(2, "0")}`; })();
    const corner = (x: number, y: number, rx: number, ry: number) => (
      <div key={`c${x}${y}`} style={{ position: "absolute", left: x, top: y, width: 90 * u, height: 90 * u, borderLeft: rx ? undefined : `${5 * u}px solid #fff`, borderRight: rx ? `${5 * u}px solid #fff` : undefined, borderTop: ry ? undefined : `${5 * u}px solid #fff`, borderBottom: ry ? `${5 * u}px solid #fff` : undefined }} />
    );
    out.push(
      <div key="cam" className="lookov" style={{ opacity: Math.min(1, a * 1.4), fontFamily: "var(--mono)", color: "#fff", textShadow: "0 0 6px rgba(0,0,0,.6)" }}>
        {corner(pad, pad, 0, 0)}{corner(W - pad - 90 * u, pad, 1, 0)}{corner(pad, H - pad - 90 * u, 0, 1)}{corner(W - pad - 90 * u, H - pad - 90 * u, 1, 1)}
        <div style={{ position: "absolute", left: pad + 40 * u, top: pad + 30 * u, fontSize: fs, fontWeight: 600, display: "flex", alignItems: "center", gap: 14 * u }}>
          <span style={{ width: 26 * u, height: 26 * u, borderRadius: "50%", background: "#ff2d2d", opacity: Math.floor(t * 2) % 2 ? 0.25 : 1 }} />REC
        </div>
        <div style={{ position: "absolute", right: pad + 40 * u, top: pad + 30 * u, fontSize: fs * 0.8 }}>▮▮▮▯</div>
        <div style={{ position: "absolute", left: pad + 40 * u, bottom: pad + 30 * u, fontSize: fs * 0.8 }}>SP ▶</div>
        <div style={{ position: "absolute", right: pad + 40 * u, bottom: pad + 30 * u, fontSize: fs }}>{tc}</div>
      </div>,
    );
  }
  if (L.glitch) {
    const fr = Math.floor(t * 15), a = L.glitch.amount;
    if (rnd(fr + 5) < 0.3 + 0.5 * a) {
      const bars = Array.from({ length: 2 + Math.floor(rnd(fr + 9) * 4 * a) }, (_, i) => (
        <div key={i} style={{
          position: "absolute", left: 0, right: 0, top: `${rnd(fr * 3 + i) * 100}%`, height: `${1 + rnd(fr * 5 + i) * 6 * a}%`,
          background: ["rgba(255,0,80,.55)", "rgba(0,220,255,.55)", "rgba(255,255,255,.5)"][i % 3], mixBlendMode: "difference",
          transform: `translateX(${(rnd(fr + i * 13) - 0.5) * 30}%)`,
        }} />
      ));
      out.push(<div key="gl" className="lookov">{bars}</div>);
    }
  }
  if (L.film) {
    const fr = Math.floor(t * 24), a = L.film.amount;
    const specks = Array.from({ length: Math.round(6 * a) + 2 }, (_, i) => (
      <i key={i} style={{ position: "absolute", left: `${rnd(fr * 7 + i) * 100}%`, top: `${rnd(fr * 11 + i) * 100}%`, width: (2 + rnd(fr + i) * 6) * u, height: (2 + rnd(fr * 2 + i) * 6) * u, borderRadius: "50%", background: "rgba(20,15,10,.6)" }} />
    ));
    const scratch = rnd(fr + 1) < 0.4 * a ? <i style={{ position: "absolute", top: 0, bottom: 0, left: `${rnd(fr + 4) * 100}%`, width: 2 * u, background: "rgba(255,255,255,.35)" }} /> : null;
    out.push(<div key="film" className="lookov" style={{ background: `radial-gradient(ellipse at center, transparent 55%, rgba(40,25,10,${0.45 * a}) 100%)` }}>{specks}{scratch}</div>);
  }
  return <>{out}</>;
}
