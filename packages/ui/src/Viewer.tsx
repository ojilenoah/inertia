import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { anim } from "./anim";
import { useStacked } from "./layout";
import type { PinchDetail } from "./touch";
import type { Background, Item, ItemState, Project, Prop } from "@moshion/engine";
import { mediaTime, groupPivot, sampleKeys, addKey, composeRotation, groupChain, magicFrame, blurTrail, cameraAt, lookAt, shapeAt, bentoAt, textShown, stackAt as stackAtTime, stackCompare, boardPos, boardRotation, boardToCanvas, canvasToBoard, canvases, itemsForCanvas, itemHidden, itemLocked, resolveFx, resolveScene, transLayers, transitionAt, wipeArea, amountAt, ITEM_PERSPECTIVE, itemWithGroupFx } from "@moshion/engine";
import type { Layer } from "@moshion/engine";
import { BentoView, ChartView, ParticlesView } from "./newitems";
import { BoardPlane, boardPointAt, fitCam, viewportDeltaAt, viewportPointAt, useStills, type Cam } from "./Board";
import { itemFxFilter, keyTimes, letterBlurs, letterColors, letterFontSizes, letterFonts, letterItalics, letterLetterSpacings, letterLineHeights, letterOpacities, letterTextCases, letterUnderlines, letterWeights, letterWordSpacings, numAt, pathPivot, pathTransform, resolveItem, resolveItemFx, setNum } from "@moshion/engine";
import { subLine } from "@moshion/engine";
import { arrowHeads, dashArray, fxOpt, hexA, lineShape, setText, taperedEnds } from "@moshion/engine";
import type { SceneEffect } from "@moshion/engine";
import type { MorphChar } from "@moshion/engine";
import { isPinned, pinCSS, pinHAt } from "@moshion/engine";
import { PinEditor } from "./PinEdit";
import { TrackOverlay } from "./TrackOverlay";
import { measurer, morphLayout } from "./textmorph";
import { groupOf, groupValues, itemState, itemsInGroup, ownValue, pieceFx, setValue, splitPieces, textAnimOf, textUnit } from "@moshion/engine";
import { pickedProp, prop } from "./EditTools";
import { useStore } from "./store";
import { Icon } from "./Icon";
import { Gizmo3D, RotationGimbal } from "./Gizmo";
import { Fader } from "./Fader";
import { BackgroundLayer, LookOverlays, MediaLookOverlays, looksTransform, mediaLooksFilter } from "./Looks";
import { paperTextureCanvas, PAPER_WASH_OPACITY } from "./paper";
import { placeAsset, useMediaSync, useMediaURL } from "./media";
import { createModelViewport, MODEL_CANVAS_SCALE } from "./model3d";
import { ExactFrame, useVideoSource } from "./videoview";
import { videoSource } from "./videoengine";
import { applyGlassBelow, closeSession, glassAnalytic, prepare, renderFrame, type RenderSession } from "./render";
import { GlassCompositor } from "./glass";
import { hasActiveVideoLabEffect } from "./videoEffectsLab";
import { GridButton, GridOverlay } from "./Grid";
import { ViewSwitcher } from "./Panels";
import { MotionOverlay, PathDrawLayer, shownMotion } from "./MotionPath";
import { LineDrawLayer } from "./Shapes";
import { LineEditor } from "./LineEdit";
import { hollowParts, itemShapeD } from "./shapeMorph";
import { pathPlace, placeCss, reshapeOutline, RESHAPABLE, maskOutline } from "./extras";
import { bakedMaskOf, depthStep, itemOutline, itemToWorld, lookShadows, maskClipPath, maskFollowers, maskItems, maskOf, mul6, pathGlyphs, pathOffsetAt, repeatCopies, textLetters, textMaskOf, toItemBox, worldToItem, type Glyph } from "./extras";

/**
 * A video clip. Playing forwards, the <video> element plays it (with its sound); paused, scrubbing or playing
 * backwards, the video engine draws the exact frame for the playhead over it (the same frame the export uses).
 */
const modelPixelRatio = (scale: number) =>
  Math.min(2, Math.max(1, window.devicePixelRatio || 1) * Math.sqrt(Math.max(1, Math.abs(scale))));

function ModelItemView({ item, state, style, selected }: { item: Item; state: ItemState; style: React.CSSProperties; selected?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewport = useRef<Awaited<ReturnType<typeof createModelViewport>> | null>(null);
  const latest = useRef({ item, state, selected });
  const [error, setError] = useState<string | null>(null);
  latest.current = { item, state, selected };
  const signature = item.model ? `${item.model.format}:${item.model.files.map((file) => file.id).join("|")}` : "";
  useEffect(() => {
    let cancelled = false;
    const target = canvas.current;
    if (!target) return;
    if (!item.model) { setError("This model is missing its imported files."); return; }
    setError(null);
    createModelViewport(target, item.model).then((view) => {
      if (cancelled) { view.dispose(); return; }
      viewport.current = view;
      const current = latest.current;
      view.render(current.item, current.state, modelPixelRatio(current.state.scale), current.selected);
    }).catch((e: unknown) => {
      if (!cancelled) setError(e instanceof Error ? e.message : String(e));
    });
    return () => { cancelled = true; viewport.current?.dispose(); viewport.current = null; };
  }, [item.id, signature, createModelViewport]);

  useEffect(() => {
    viewport.current?.render(item, state, modelPixelRatio(state.scale), selected);
  }, [item, state.x, state.y, state.z, state.rx, state.ry, state.rz, state.scale, state.opacity, item.w, item.h, selected]);

  const startScale = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!selected || e.button !== 0) return;
    const view = viewport.current;
    if (!view || typeof view.scaleDragAt !== "function") return;
    const handle = view.scaleDragAt(e.clientX, e.clientY);
    if (!handle) return;
    e.preventDefault();
    e.stopPropagation();
    const scale = pickedProp(item.id, undefined, "scale");
    const initialScale = scale.get();
    const startX = e.clientX, startY = e.clientY, pointerId = e.pointerId;
    useStore.getState().checkpoint();
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const progress = ((ev.clientX - startX) * handle.directionX + (ev.clientY - startY) * handle.directionY) / handle.radius;
      const factor = Math.max(0.02, 1 + progress * (ev.shiftKey ? 0.2 : 1));
      scale.set(Math.sign(initialScale || 1) * Math.max(0.02, Math.abs(initialScale) * factor));
    };
    const finish = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  };

  const margin = `${(1 - MODEL_CANVAS_SCALE) * 50}%`;
  const canvasSize = `${MODEL_CANVAS_SCALE * 100}%`;
  return (
    <div className="obj" data-id={item.id} style={{
      ...style,
      transform: `perspective(${ITEM_PERSPECTIVE}px) translateZ(${state.z}px) scale(${state.scale}) scaleX(${item.mirrorX && !isPinned(item) ? -1 : 1}) scaleY(${item.mirrorY && !isPinned(item) ? -1 : 1})`,
      transformOrigin: "center center",
      borderRadius: 0,
      overflow: "visible",
    }}>
      <canvas ref={canvas} aria-label="3D model viewport; drag a blue bounds edge to scale"
        onPointerDown={startScale}
        onPointerMove={(e) => {
          if (e.buttons) return;
          const view = viewport.current;
          e.currentTarget.style.cursor = selected && view && typeof view.scaleDragAt === "function" && view.scaleDragAt(e.clientX, e.clientY) ? "nwse-resize" : "";
        }}
        onPointerLeave={(e) => { if (!e.buttons) e.currentTarget.style.cursor = ""; }}
        style={{ position: "absolute", left: margin, top: margin, display: "block", width: canvasSize, height: canvasSize, pointerEvents: "auto" }} />
      {error && <span style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", padding: 8, color: "#b42318", background: "#ffffffdd", fontSize: 12, textAlign: "center" }}>{error}</span>}
    </div>
  );
}

function VideoFace({ item, time }: { item: Item; time: number }) {
  const url = useMediaURL(item.src);
  const ref = useRef<HTMLVideoElement>(null);
  const playing = useStore((s) => s.playing);
  const exactWanted = !playing || !!item.reverse;
  const src = useVideoSource(item.src, exactWanted);
  const exact = !!src && exactWanted;
  useMediaSync(ref, item, url, exact, time);
  const look: React.CSSProperties = { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: item.fit === "contain" ? "contain" : "cover", transform: `translate(${item.imgX ?? 0}%, ${item.imgY ?? 0}%) scale(${item.imgZoom ?? 1})` };
  if (!url) return <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", color: "#888", font: "500 28px var(--mono)" }}>Loading video…</div>;
  return <>
    <video ref={ref} src={url} playsInline preload="metadata" style={look} />
    {src && <ExactFrame src={src} time={mediaTime(item, time - item.start, src.dur)} active={exact} style={look} />}
  </>;
}
function AudioPlayer({ item }: { item: Item }) {
  const url = useMediaURL(item.src);
  const ref = useRef<HTMLAudioElement>(null);
  useMediaSync(ref, item, url);
  return url ? <audio ref={ref} src={url} preload="auto" /> : null;
}

const STAR = "polygon(50% 0,61% 35%,98% 35%,68% 57%,79% 91%,50% 70%,21% 91%,32% 57%,2% 35%,39% 35%)";

function VideoLabCanvasPreview({ project, t }: { project: Project; t: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef({ project, t });
  const queueRef = useRef<() => void>(() => {});
  const [ready, setReady] = useState(false);
  latest.current = { project, t };
  const signature = [
    project.width, project.height,
    ...project.items.map((item) => `${item.id}:${item.src ?? ""}:${item.fill.startsWith("url(") ? item.fill : ""}:${item.textFill?.src ?? ""}:${item.textFill?.url ?? ""}`),
    ...(project.backgrounds ?? []).map((background) => `${background.id}:${background.src ?? ""}`),
  ].join("|");

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = 640, height = Math.max(1, Math.round(width * project.height / project.width));
    canvas.width = width; canvas.height = height;
    let disposed = false, running = false, pending = false;
    let session: RenderSession | null = null;
    let renderTask: Promise<void> = Promise.resolve();
    const queue = () => {
      pending = true;
      if (running || !session || disposed) return;
      running = true;
      renderTask = (async () => {
        while (pending && !disposed && session) {
          pending = false;
          const current = latest.current;
          await renderFrame(canvas, current.project, current.t, session);
          if (!disposed) setReady(true);
        }
      })().catch((error: unknown) => {
        if (!disposed) {
          setReady(false);
          console.error("Could not render the Video Effects Lab preview.", error);
        }
      }).finally(() => {
        running = false;
        if (pending && !disposed) queue();
      });
    };
    queueRef.current = queue;
    setReady(false);
    prepare(project, width, height).then((prepared) => {
      if (disposed) { void closeSession(prepared); return; }
      session = prepared;
      queue();
    }).catch((error: unknown) => {
      if (!disposed) console.error("Could not prepare the Video Effects Lab preview.", error);
    });
    return () => {
      disposed = true; pending = false; queueRef.current = () => {};
      void renderTask.then(() => session ? closeSession(session) : undefined);
    };
  }, [signature]);

  useEffect(() => { queueRef.current(); }, [project, t]);
  return <canvas ref={canvasRef} className="lab-look-preview" aria-hidden="true" style={{ opacity: ready ? 1 : 0 }} />;
}

/** Items back-to-front: lower tracks first, so upper tracks draw on top. */
function drawOrder(p: Project, t: number, selected: string | null, canvas?: Background): Item[] {
  // a camera is only drawn (as its frame) while it's selected
  const source = canvas ? itemsForCanvas(p, canvas) : p.items;
  return [...source].filter((i) => i.kind !== "audio" && i.kind !== "motion" && i.kind !== "effect" && (i.kind !== "camera" || i.id === selected) && !itemHidden(p, i)).sort(stackCompare(p, t));
}

/**
 * Each item gets its own perspective and the canvas stays flat, so items never slice
 * through each other in 3D: stacking follows layer order only, like a compositor.
 */
const xf = (s: ItemState) =>
  `perspective(${ITEM_PERSPECTIVE}px) translateZ(${s.z}px) rotateX(${s.rx}deg) rotateY(${s.ry}deg) rotateZ(${s.rz}deg) scale(${s.scale})`;
/**
 * A shape's outline as a soft-edged mask (an SVG picture of the outline) instead of a hard clip:
 * the browser smooths a mask's edges properly, also when the shape is tilted in 3D or scaled up,
 * where a clip-path edge comes out jagged.
 */
const maskCache = new Map<string, string>();
function shapeMaskCss(d: string, w: number, h: number, evenodd?: boolean): React.CSSProperties {
  const key = `${w}|${h}|${evenodd ? 1 : 0}|${d}`;
  let url = maskCache.get(key);
  if (!url) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="none"><path d="${d}" fill="#000"${evenodd ? ' fill-rule="evenodd"' : ""} shape-rendering="geometricPrecision"/></svg>`;
    url = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    if (maskCache.size > 300) maskCache.clear();
    maskCache.set(key, url);
  }
  return { maskImage: url, WebkitMaskImage: url, maskSize: "100% 100%", WebkitMaskSize: "100% 100%", maskRepeat: "no-repeat", WebkitMaskRepeat: "no-repeat" } as React.CSSProperties;
}
/** A hollow item's mask: its outline with the hole (the same shape, `t` in) cut out. */
function hollowMaskCss(outer: { d: string; evenodd?: boolean }, inner: { d: string; evenodd?: boolean }, t: number, w: number, h: number): React.CSSProperties {
  const key = `h|${w}|${h}|${t}|${outer.d}|${inner.d}`;
  let url = maskCache.get(key);
  if (!url) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="none"><defs><mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="${w}" height="${h}"><path d="${outer.d}" fill="#fff"${outer.evenodd ? ' fill-rule="evenodd"' : ""}/><path d="${inner.d}" transform="translate(${t} ${t})" fill="#000"${inner.evenodd ? ' fill-rule="evenodd"' : ""}/></mask></defs><rect width="${w}" height="${h}" fill="#000" mask="url(#m)"/></svg>`;
    url = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    if (maskCache.size > 300) maskCache.clear();
    maskCache.set(key, url);
  }
  return { maskImage: url, WebkitMaskImage: url, maskSize: "100% 100%", WebkitMaskSize: "100% 100%", maskRepeat: "no-repeat", WebkitMaskRepeat: "no-repeat" } as React.CSSProperties;
}
const STAR_PTS = [[50, 0], [61, 35], [98, 35], [68, 57], [79, 91], [50, 70], [21, 91], [32, 57], [2, 35], [39, 35]];
const starD = (w: number, h: number) => STAR_PTS.map(([x, y], i) => `${i ? "L" : "M"}${(x * w) / 100} ${(y * h) / 100}`).join("") + "Z";

/** Where a point of an item (u, v from its centre, in its own px) shows on the canvas: its turn, 3D tilt and scale. */
function screenPoint(s: ItemState, u: number, v: number): [number, number] {
  const r = Math.PI / 180;
  let x = u * s.scale, y = v * s.scale, z = 0;
  let c = Math.cos(s.rz * r), n = Math.sin(s.rz * r);
  [x, y] = [x * c - y * n, x * n + y * c];
  c = Math.cos(s.ry * r); n = Math.sin(s.ry * r);
  [x, z] = [x * c + z * n, -x * n + z * c];
  c = Math.cos(s.rx * r); n = Math.sin(s.rx * r);
  [y, z] = [y * c - z * n, y * n + z * c];
  const f = ITEM_PERSPECTIVE / Math.max(1, ITEM_PERSPECTIVE - (z + s.z));
  return [s.x + x * f, s.y + y * f];
}

/** Items that can be corner-pinned (lines and paths have their own points; sound and the camera aren't drawn). */
export const PINNABLE = (it: Item) => !["line", "motion", "audio", "camera", "model"].includes(it.kind);

/** Not turned in 3D: drawn as a plain 2D layer, which the browser redraws sharp at any size. */
const isFlat = (s: ItemState) => Math.abs(s.rx % 360) < 0.01 && Math.abs(s.ry % 360) < 0.01 && Math.abs(s.z) < 0.01;

/** Stacked layers that give text or a shape real depth. */
function extrusion(item: Item, depth: number, color: string) {
  const n = Math.min(Math.round(depth), 60);
  if (!n) return undefined;
  const d = depthStep(item, color); // which way, and its colour (visible on dark and light colours)
  return Array.from({ length: n }, (_, i) => `${((i + 1) * d.dx).toFixed(2)}px ${((i + 1) * d.dy).toFixed(2)}px 0 ${d.color}`).join(",");
}

function lookFilter(item: Item) {
  const l = item.look;
  if (!l) return undefined;
  const f: string[] = [];
  if (l.blur) f.push(`blur(${l.blur}px)`);
  f.push(...lookShadows(item));
  return f.length ? f.join(" ") : undefined;
}

/** A mask on text running along a path: its outline on the canvas, as a clip for the letters (they're drawn on the canvas, not in the text's box). */
function pathTextClip(project: Project, it: Item, t: number): string | undefined {
  const mo = maskOutline(project, it, t);
  if (!mo || !mo.rings.length) return undefined;
  const d = mo.rings.map((r) => r.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("") + "Z").join("");
  return mo.invert ? `path(evenodd, "M-99999 -99999H99999V99999H-99999Z${d}")` : `path(nonzero, "${d}")`;
}

/** Text running along a line, motion path or shape outline: each letter placed by its own matrix. */
function TextOnPath({ item, s, g, clip, fonts, local = 0, bounds, selected, flashOverlay = false, glowOverlay = false }: { item: Item; s: ItemState; g: { glyphs: Glyph[]; size: number; textWidth: number; center: { x: number; y: number; angle: number } }; clip?: string; fonts?: Map<number, string> | null; local?: number; bounds?: { width: number; height: number }; selected?: { start: number; end: number } | null; flashOverlay?: boolean; glowOverlay?: boolean }) {
  const fx = item.fx?.some((f) => !f.off && (f.amount > 0 || f.keys?.some((k) => k.v > 0))) ? `url(#fxi-${item.id})` : "";
  const shadow = item.textShadow ? `drop-shadow(${item.textShadow.x}px ${item.textShadow.y}px ${item.textShadow.blur}px ${item.textShadow.color})` : undefined;
  const colors = letterColors(item, local);
  const sizes = letterFontSizes(item, local);
  const letterSpacings = letterLetterSpacings(item, local);
  const opacities = letterOpacities(item, local);
  const blurs = letterBlurs(item, local);
  const textCases = letterTextCases(item, local);
  const underlines = letterUnderlines(item, local);
  const weights = letterWeights(item, local);
  const italics = letterItalics(item, local);
  const videoFrame = useVideoFrame(item.textFill?.kind === "video" ? item.textFill.src : undefined, item, item.start + local);
  const imageURL = item.textFill?.kind === "image" ? item.textFill.url : undefined;
  const imageSize = useImageSize(imageURL);
  const uid = useId().replace(/:/g, "");
  const fillId = `path-fill-${uid}`;
  const hasMedia = item.textFill?.kind === "video" ? !!videoFrame : !!imageURL;
  const usesFill = hasMedia || !!item.textGradient;
  const fill = usesFill ? `url(#${fillId})` : item.color ?? "#111";
  const pad = item.textBg ? item.textPad ?? 24 : 0;
  const boxW = Math.max(g.textWidth + pad * 2, 1), boxH = Math.max(g.size * (item.lineHeight ?? 0.9) + pad * 2, 1);
  const mediaURL = item.textFill?.kind === "video" ? videoFrame?.url : imageURL;
  const mediaSize = item.textFill?.kind === "video" ? videoFrame : imageSize;
  const mediaScale = mediaSize?.w ? Math.max(boxW / mediaSize.w, boxH / mediaSize.h) * (item.textFill?.zoom ?? 1) : 1;
  const mediaW = (mediaSize?.w ?? boxW) * mediaScale, mediaH = (mediaSize?.h ?? boxH) * mediaScale;
  const angle = ((item.textGradient?.angle ?? 0) * Math.PI) / 180;
  const gradLength = Math.abs(boxW * Math.sin(angle)) + Math.abs(boxH * Math.cos(angle));
  const gradDX = Math.sin(angle) * gradLength / 2, gradDY = -Math.cos(angle) * gradLength / 2;
  const filters = [fx, lookFilter(item), s.blur ? `blur(${s.blur}px)` : "", flashOverlay ? `url(#white-flash-path-${item.id})` : glowOverlay ? `url(#glow-flash-path-${item.id})` : ""].filter((value) => value && value !== "none").join(" ");
  const glowRadius = 16, filterMargin = glowRadius * 4;
  return (
    <svg className="tpath" width="100%" height="100%" style={{ position: "absolute", left: 0, top: 0, overflow: "visible", pointerEvents: "none", opacity: s.opacity * (flashOverlay ? s.whiteFlash ?? 0 : glowOverlay ? s.whiteFlashGlow ?? 0 : s.whiteFlashActive ? 0 : 1), mixBlendMode: flashOverlay || glowOverlay ? "normal" : item.blend && item.blend !== "normal" ? item.blend : undefined, filter: filters || undefined, clipPath: clip }}>
      <defs>
        {flashOverlay && <filter id={`white-flash-path-${item.id}`} colorInterpolationFilters="sRGB"><feFlood floodColor={s.whiteFlashColor ?? "#ffffff"} result="flash" /><feComposite in="flash" in2="SourceAlpha" operator="in" /></filter>}
        {glowOverlay && <filter id={`glow-flash-path-${item.id}`} filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" x={-filterMargin} y={-filterMargin} width={(bounds?.width ?? 1920) + filterMargin * 2} height={(bounds?.height ?? 1080) + filterMargin * 2} colorInterpolationFilters="sRGB">
          <feMorphology in="SourceAlpha" operator="dilate" radius={Math.max(1, glowRadius * 0.3)} result="expanded" />
          <feGaussianBlur in="expanded" stdDeviation={Math.max(1, glowRadius * 0.55)} result="soft" />
          <feFlood floodColor={s.whiteFlashColor ?? "#ffffff"} result="color" />
          <feComposite in="color" in2="soft" operator="in" result="coloredGlow" />
          <feComposite in="coloredGlow" in2="SourceAlpha" operator="out" />
        </filter>}
        {!hasMedia && item.textGradient && <linearGradient id={fillId} gradientUnits="userSpaceOnUse" x1={g.center.x - gradDX} y1={g.center.y - gradDY} x2={g.center.x + gradDX} y2={g.center.y + gradDY}>
          <stop offset="0%" stopColor={item.textGradient.from} /><stop offset="100%" stopColor={item.textGradient.to} />
        </linearGradient>}
        {hasMedia && mediaURL && <pattern id={fillId} patternUnits="userSpaceOnUse" patternContentUnits="userSpaceOnUse" x={0} y={0} width={100000} height={100000}>
          <image href={mediaURL} x={g.center.x - mediaW / 2} y={g.center.y - mediaH / 2} width={mediaW} height={mediaH} preserveAspectRatio="none" />
        </pattern>}
      </defs>
      <g fontSize={g.size} fontWeight={item.fontWeight ?? 800} fontStyle={item.italic ? "italic" : undefined}
        fontFamily={item.fontFamily ? `"${item.fontFamily}", var(--sans)` : "var(--sans)"} dominantBaseline="central" textRendering="geometricPrecision">
        {/* every letter can be picked (and dragged along) as the text itself, wherever it sits along the path */}
        {g.glyphs.map((q, i) => {
          const matrix = `matrix(${q.m.map((v) => +v.toFixed(4)).join(" ")})`;
          const letterFill = q.color ?? colors?.get(q.i) ?? fill;
          const fontFamily = fonts?.get(q.i) ? `"${fonts.get(q.i)}", var(--sans)` : undefined;
          const glyphSize = sizes?.get(q.i) ?? q.fontSize ?? g.size;
          const glyphFilter = [q.blur ? `blur(${q.blur}px)` : "", blurs?.get(q.i) ? `blur(${blurs.get(q.i)}px)` : "", shadow].filter(Boolean).join(" ") || undefined;
          const glyphText = caseOfText(q.ch, textCases?.get(q.i) ?? item.textCase);
          const isSelected = !!selected && q.i >= selected.start && q.i < selected.end;
          const glyphOpacity = (opacities?.get(q.i) ?? 1) * q.a;
          return <g key={i} transform={matrix} opacity={glyphOpacity < 1 ? glyphOpacity : undefined}>
            {isSelected && <rect x={-q.w / 2 - pad / 2} y={-glyphSize * 0.65} width={q.w + pad} height={glyphSize * 1.3} rx={2} fill="var(--sel)" fillOpacity={0.3} />}
            {item.textBg && <rect x={-q.w / 2 - pad} y={-glyphSize / 2 - pad} width={q.w + pad * 2} height={glyphSize + pad * 2} rx={item.radius ?? 0} fill={item.textBg} fillOpacity={item.bgOpacity ?? 1} />}
            <text data-pathtext={item.id} style={{ pointerEvents: "auto", cursor: "grab", fontFamily, letterSpacing: `${letterSpacings?.get(q.i) ?? item.letterSpacing ?? -0.04}em`, filter: glyphFilter }} fontSize={glyphSize} fontWeight={weights?.get(q.i) ?? item.fontWeight ?? 800} fontStyle={(italics?.get(q.i) ?? item.italic) ? "italic" : "normal"} x={-q.w / 2} y={0}
              fill={letterFill} stroke={item.stroke?.width ? item.stroke.color : undefined} strokeWidth={item.stroke?.width || undefined} strokeLinejoin="round">{glyphText}</text>
            {(underlines?.get(q.i) ?? item.underline) && <rect x={-q.w / 2} y={glyphSize * 0.16} width={q.w} height={Math.max(1, glyphSize * 0.06)} fill={letterFill} filter={glyphFilter} />}
          </g>;
        })}
      </g>
    </svg>
  );
}
let sansStack = "";
/**
 * A text mask: the letters (in the masked item's own box) drawn white in an SVG mask — black ones cut out of a
 * white sheet to keep what's outside them. Letter animations, the typewriter and curved text are followed.
 * With an edge cut, the near half stays open and only the letters show past the edge.
 */
function TextMaskDefs({ project, item, s, t }: { project: Project; item: Item; s: ItemState; t: number }) {
  const tm = textMaskOf(project, item, t);
  if (!tm) return null;
  const L = textLetters(project, tm.by, t, appSans());
  const W = worldToItem(s, item), id = `tmask-${item.id}`;
  const poly = (pts: [number, number][]) => pts.map((p, n) => { const q = toItemBox(s, item, p); return `${n ? "L" : "M"}${q[0].toFixed(1)} ${q[1].toFixed(1)}`; }).join("") + "Z";
  const by = tm.by;
  const letters = L ? L.pieces.map((pc, n) => (
    <text key={n} x={pc.x} y={pc.y} transform={`matrix(${mul6(W, pc.m).map((v) => +v.toFixed(5)).join(" ")})`} fillOpacity={pc.o < 1 ? pc.o : undefined}
      fontFamily={by.fontFamily ? `"${by.fontFamily}", ${appSans()}` : appSans()} fontSize={L.size} fontWeight={by.fontWeight ?? 800} fontStyle={by.italic ? "italic" : undefined}
      dominantBaseline={L.central ? "central" : undefined} style={{ letterSpacing: `${L.spacing}px`, wordSpacing: `${L.wordSpacing}px`, whiteSpace: "pre" }}>{pc.text}</text>
  )) : null;
  // the text's own mask (it can be masked too): only the letters it lets show do the masking
  const own = maskOutline(project, by, t);
  const ownD = own ? (own.invert ? `M${-1e5} ${-1e5}H${1e5}V${1e5}H${-1e5}Z` : "") + own.rings.map((r) => poly(r)).join("") : null;
  const lettersOwn = ownD ? <g clipPath={`url(#${id}-own)`}>{letters}</g> : letters;
  const content = (fill: string) => (
    <g fill={fill}>
      {tm.edge && <path d={poly(tm.edge.near)} />}
      {tm.edge ? <g clipPath={`url(#${id}-far)`}>{lettersOwn}</g> : lettersOwn}
    </g>
  );
  return (
    <svg width={0} height={0} style={{ position: "absolute" }} aria-hidden="true">
      <defs>
        {tm.edge && <clipPath id={`${id}-far`} clipPathUnits="userSpaceOnUse"><path d={poly(tm.edge.far)} /></clipPath>}
        {ownD && <clipPath id={`${id}-own`} clipPathUnits="userSpaceOnUse"><path d={ownD} clipRule={own!.invert ? "evenodd" : "nonzero"} /></clipPath>}
        <mask id={id} maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse" x={-1e5} y={-1e5} width={2e5} height={2e5}>
          {tm.invert ? <><rect x={-1e5} y={-1e5} width={2e5} height={2e5} fill="#fff" />{content("#000")}</> : content("#fff")}
        </mask>
      </defs>
    </svg>
  );
}

function BakedMaskDefs({ project, item, s, t }: { project: Project; item: Item; s: ItemState; t: number }) {
  const bakedMask = bakedMaskOf(project, item);
  if (!bakedMask) return null;
  const raw = bakedMask.by, mask = resolveItem(raw, t - raw.start);
  const href = mask.fill.match(/^url\(["']?(.*?)["']?\)$/s)?.[1];
  if (!href || !mask.w || !mask.h) return null;
  const ms = itemState(project, raw, t);
  const point = (x: number, y: number) => {
    const px = raw.mirrorX && !isPinned(raw) ? raw.w - x : x;
    const py = raw.mirrorY && !isPinned(raw) ? raw.h - y : y;
    return toItemBox(s, item, itemToWorld(ms, raw, [px, py]));
  };
  const p0 = point(0, 0), px = point(mask.w, 0), py = point(0, mask.h);
  const matrix = [
    (px[0] - p0[0]) / mask.w, (px[1] - p0[1]) / mask.w,
    (py[0] - p0[0]) / mask.h, (py[1] - p0[1]) / mask.h, p0[0], p0[1],
  ].map((value) => +value.toFixed(5)).join(" ");
  const shiftX = (mask.imgX ?? 0) * mask.w / 100, shiftY = (mask.imgY ?? 0) * mask.h / 100;
  const zoom = mask.imgZoom ?? 1;
  const imageTransform = `translate(${shiftX} ${shiftY}) translate(${mask.w / 2} ${mask.h / 2}) scale(${zoom}) translate(${-mask.w / 2} ${-mask.h / 2})`;
  const id = `baked-mask-${item.id}`;
  const image = <image href={href} width={mask.w} height={mask.h}
    preserveAspectRatio={`xMidYMid ${mask.fit === "contain" ? "meet" : "slice"}`}
    transform={imageTransform} />;
  return (
    <svg width={0} height={0} style={{ position: "absolute" }} aria-hidden="true">
      <defs>
        {bakedMask.invert && <filter id={`${id}-black`}><feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0" /></filter>}
        <mask id={id} maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse" x={0} y={0} width={item.w} height={item.h}
          style={{ maskType: bakedMask.invert ? "luminance" : "alpha" }}>
          {bakedMask.invert && <rect width={item.w} height={item.h} fill="#fff" />}
          <g transform={`matrix(${matrix})`}>{bakedMask.invert ? <g filter={`url(#${id}-black)`}>{image}</g> : image}</g>
        </mask>
        <rect width={item.w} height={item.h} fill="#fff" mask={`url(#${id})`} />
      </defs>
    </svg>
  );
}

/** A scratch canvas for picking text by its letters. */
let hitCtx: CanvasRenderingContext2D | null = null;
/** Text on a path: its box sits at the middle of the curved text, turned along the path there. */
function onPathBox(_p: Project, it: Item, s: ItemState, g: { center: { x: number; y: number; angle: number } } | null): ItemState {
  return g && it.onPath ? { ...s, x: g.center.x, y: g.center.y, rz: g.center.angle, rx: 0, ry: 0, z: 0 } : s;
}
/** The app's text font stack (it's set on the app's root element, the same one the canvas text uses). */
const appSans = () => {
  if (sansStack) return sansStack;
  const mo = document.querySelector(".mo");
  const v = (mo ? getComputedStyle(mo).getPropertyValue("--sans") : "").trim();
  if (v) sansStack = v; // only remembered once found
  return v || "sans-serif";
};

/** Text where selected letters have their own colour and/or font. */
function ColoredText({ text, colors, sizes, fonts, letterSpacings, lineHeights, opacities, blurs, textCases, underlines, weights, italics, wordSpacings, selected, offset = 0 }: { text: string; colors?: Map<number, string> | null; sizes?: Map<number, number> | null; fonts?: Map<number, string> | null; letterSpacings?: Map<number, number> | null; lineHeights?: Map<number, number> | null; opacities?: Map<number, number> | null; blurs?: Map<number, number> | null; textCases?: Map<number, NonNullable<Item["textCase"]>> | null; underlines?: Map<number, boolean> | null; weights?: Map<number, number> | null; italics?: Map<number, boolean> | null; wordSpacings?: Map<number, number> | null; selected?: { start: number; end: number } | null; offset?: number }) {
  const runs: { s: string; c?: string; z?: number; f?: string; ls?: number; lh?: number; o?: number; b?: number; tc?: NonNullable<Item["textCase"]>; u?: boolean; w?: number; i?: boolean; ws?: number; sel?: boolean }[] = [];
  [...text].forEach((ch, i) => {
    const at = offset + i, c = colors?.get(at), z = sizes?.get(at), f = fonts?.get(at), ls = letterSpacings?.get(at), lh = lineHeights?.get(at), o = opacities?.get(at), b = blurs?.get(at), tc = textCases?.get(at), u = underlines?.get(at), w = weights?.get(at), italic = italics?.get(at), ws = wordSpacings?.get(at), sel = !!selected && at >= selected.start && at < selected.end, last = runs[runs.length - 1];
    if (last && last.c === c && last.z === z && last.f === f && last.ls === ls && last.lh === lh && last.o === o && last.b === b && last.tc === tc && last.u === u && last.w === w && last.i === italic && last.ws === ws && last.sel === sel) last.s += ch;
    else runs.push({ s: ch, c, z, f, ls, lh, o, b, tc, u, w, i: italic, ws, sel });
  });
  return <>{runs.map((r, i) => (r.c || r.z !== undefined || r.f || r.ls !== undefined || r.lh !== undefined || r.o !== undefined || r.b !== undefined || r.tc !== undefined || r.u !== undefined || r.w !== undefined || r.i !== undefined || r.ws !== undefined || r.sel ? <span key={i} className={r.sel ? "tselect" : undefined} style={{ color: r.c, WebkitTextFillColor: r.c, fontSize: r.z, fontFamily: r.f ? `"${r.f}", var(--sans)` : undefined, letterSpacing: r.ls === undefined ? undefined : `${r.ls}em`, lineHeight: r.lh, opacity: r.o, filter: r.b ? `blur(${r.b}px)` : undefined, textTransform: r.tc === undefined ? undefined : r.tc, textDecoration: r.u === undefined ? undefined : r.u ? "underline" : "none", wordSpacing: r.ws === undefined ? undefined : `${r.ws}em`, fontWeight: r.w, fontStyle: r.i === undefined ? undefined : r.i ? "italic" : "normal" }}>{r.s}</span> : r.s))}</>;
}

/** Text whose letters / words / lines animate one by one. Letters of a word stay together when wrapping. */
type LetterFill = { image: string; nat?: { w: number; h: number }; zoom: number };
/** Each moving letter carries its own slice of the picture / gradient, lined up as if it covered the whole text. */
function fillLetter(el: HTMLElement | null, fill: LetterFill | undefined) {
  if (!el || !fill) return;
  const box = el.offsetParent as HTMLElement | null;
  if (!box) return;
  const W = box.clientWidth, H = box.clientHeight;
  let bw = W, bh = H;
  if (fill.nat?.w) { const k = Math.max(W / fill.nat.w, H / fill.nat.h) * fill.zoom; bw = fill.nat.w * k; bh = fill.nat.h * k; }
  el.style.backgroundSize = `${bw}px ${bh}px`;
  el.style.backgroundPosition = `${(W - bw) / 2 - el.offsetLeft}px ${(H - bh) / 2 - el.offsetTop}px`;
}
const sizes = new Map<string, { w: number; h: number }>();
function useImageSize(url: string | undefined) {
  const [, bump] = useState(0);
  useEffect(() => {
    if (!url || sizes.has(url)) return;
    const im = new Image(); im.onload = () => { sizes.set(url, { w: im.naturalWidth, h: im.naturalHeight }); bump((n) => n + 1); }; im.src = url;
  }, [url]);
  return url ? sizes.get(url) : undefined;
}

function AnimatedText({ item, text, local, colors, sizes, fonts, letterSpacings, lineHeights, opacities, blurs, textCases, underlines, weights, italics, wordSpacings, selected, fill }: { item: Item; text: string; local: number; colors?: Map<number, string> | null; sizes?: Map<number, number> | null; fonts?: Map<number, string> | null; letterSpacings?: Map<number, number> | null; lineHeights?: Map<number, number> | null; opacities?: Map<number, number> | null; blurs?: Map<number, number> | null; textCases?: Map<number, NonNullable<Item["textCase"]>> | null; underlines?: Map<number, boolean> | null; weights?: Map<number, number> | null; italics?: Map<number, boolean> | null; wordSpacings?: Map<number, number> | null; selected?: { start: number; end: number } | null; fill?: LetterFill }) {
  const unit = textUnit(item);
  const pieces = splitPieces(text, unit);
  const n = pieces.filter((p) => p.anim).length;
  let i = -1, pos = 0;
  const one = (p: { text: string; anim: boolean }, key: number) => {
    const at = pos; pos += [...p.text].length;
    if (!p.anim) return colors || sizes || fonts || letterSpacings || lineHeights || opacities || blurs || textCases || underlines || weights || italics || wordSpacings || selected
      ? <ColoredText text={p.text} colors={colors} sizes={sizes} fonts={fonts} letterSpacings={letterSpacings} lineHeights={lineHeights} opacities={opacities} blurs={blurs} textCases={textCases} underlines={underlines} weights={weights} italics={italics} wordSpacings={wordSpacings} selected={selected} offset={at} />
      : p.text;
    i++;
    const f = pieceFx(item, local, i, n, p.text);
    const own = colors?.get(at), ownFont = fonts?.get(at), ownWeight = weights?.get(at), ownItalic = italics?.get(at);
    return (
      <span key={key} ref={(el) => fillLetter(el, fill)} style={{
        display: "inline-block", whiteSpace: "pre", opacity: f.o, color: fill ? "transparent" : f.color ?? own,
        fontFamily: ownFont ? `"${ownFont}", var(--sans)` : undefined,
        fontWeight: ownWeight, fontStyle: ownItalic === undefined ? undefined : ownItalic ? "italic" : "normal",
        ...(fill ? { backgroundImage: fill.image, backgroundRepeat: "no-repeat", WebkitBackgroundClip: "text", backgroundClip: "text" } : {}),
        transform: `translate(${f.dx}px, ${f.dy}px) rotate(${f.r}deg) rotateY(${f.ry}deg) rotateX(${f.rx}deg) skewX(${f.sk}deg) scale(${f.s * f.sx}, ${f.s * f.sy})`,
        filter: f.blur ? `blur(${f.blur}px)` : undefined,
      }}>{colors || sizes || fonts || letterSpacings || lineHeights || opacities || blurs || textCases || underlines || weights || italics || wordSpacings || selected ? <ColoredText text={f.text ?? p.text} colors={colors} sizes={sizes} fonts={fonts} letterSpacings={letterSpacings} lineHeights={lineHeights} opacities={opacities} blurs={blurs} textCases={textCases} underlines={underlines} weights={weights} italics={italics} wordSpacings={wordSpacings} selected={selected} offset={at} /> : f.text ?? p.text}</span>
    );
  };
  if (unit !== "letter") return <>{pieces.map(one)}</>;
  // group letters into words so a wrapped line never splits a word
  const words = text.split(/(\s+)/).filter(Boolean);
  let k = 0;
  return <>{words.map((w, wi) => /^\s+$/.test(w)
    ? ((pos += [...w].length), w)
    : <span key={"w" + wi} style={{ display: "inline-block", whiteSpace: "nowrap" }}>{[...w].map((ch) => one({ text: ch, anim: true }, k++))}</span>)}</>;
}

/**
 * Text changing between two text keyframes, in place: shared letters slide from their old spot to their new one, the
 * others leave or arrive where they stand (in the chosen kind of change), and the text never spreads sideways.
 */
function MorphText({ item, tx, colors, sizes, fonts, letterSpacings, lineHeights, opacities, blurs, textCases, underlines, weights, italics, wordSpacings, selected }: { item: Item; tx: { morph?: MorphChar[]; from?: string; to?: string; u?: number }; colors?: Map<number, string> | null; sizes?: Map<number, number> | null; fonts?: Map<number, string> | null; letterSpacings?: Map<number, number> | null; lineHeights?: Map<number, number> | null; opacities?: Map<number, number> | null; blurs?: Map<number, number> | null; textCases?: Map<number, NonNullable<Item["textCase"]>> | null; underlines?: Map<number, boolean> | null; weights?: Map<number, number> | null; italics?: Map<number, boolean> | null; wordSpacings?: Map<number, number> | null; selected?: { start: number; end: number } | null }) {
  const size = item.fontSize ?? 100, lh = size * (item.lineHeight ?? 0.9), pad = item.textBg ? item.textPad ?? 24 : 0;
  const font = `${item.italic ? "italic " : ""}${item.fontWeight ?? 800} ${size}px ${item.fontFamily ? `"${item.fontFamily}", ${appSans()}` : appSans()}`;
  const L = morphLayout(tx.morph ?? [], tx.from ?? "", tx.to ?? "", tx.u ?? 0, {
    measure: measurer(font, (item.letterSpacing ?? -0.04) * size, (item.wordSpacing ?? 0) * size),
    align: item.align ?? "left", maxW: item.wrap ? Math.max(1, item.w - pad * 2) : null, caseOf: (s) => caseOfText(s, item.textCase),
  });
  const lineHeightsByLine = Array.from({ length: L.lines }, () => item.lineHeight ?? 0.9);
  for (const c of L.chars) {
    const styleIndex = c.toIndex >= 0 ? c.toIndex : c.fromIndex;
    lineHeightsByLine[c.line] = Math.max(lineHeightsByLine[c.line], lineHeights?.get(styleIndex) ?? item.lineHeight ?? 0.9);
  }
  const lineTops = lineHeightsByLine.map((_, i) => lineHeightsByLine.slice(0, i).reduce((sum, value) => sum + value * size, 0));
  const totalHeight = lineHeightsByLine.reduce((sum, value) => sum + value * size, 0);
  return (
    <span style={{ position: "relative", display: "inline-block", width: L.w, height: totalHeight, verticalAlign: "top" }}>
      {L.chars.map((c, i) => {
        const styleIndex = c.toIndex >= 0 ? c.toIndex : c.fromIndex;
        return c.op <= 0.001 || c.sc * c.sy <= 0.001 ? null : (
          <span key={i} className={selected && styleIndex >= selected.start && styleIndex < selected.end ? "tselect" : undefined} style={{ position: "absolute", left: c.x, top: lineTops[c.line], height: lh, lineHeight: `${lineHeights?.get(styleIndex) ?? item.lineHeight ?? 0.9}em`, whiteSpace: "pre", opacity: (opacities?.get(styleIndex) ?? 1) * c.op, color: colors?.get(styleIndex), fontSize: sizes?.get(styleIndex), fontFamily: fonts?.get(styleIndex) ? `"${fonts.get(styleIndex)}", var(--sans)` : undefined, letterSpacing: letterSpacings?.get(styleIndex) === undefined ? undefined : `${letterSpacings.get(styleIndex)}em`, wordSpacing: wordSpacings?.get(styleIndex) === undefined ? undefined : `${wordSpacings.get(styleIndex)}em`, fontWeight: weights?.get(styleIndex), fontStyle: italics?.get(styleIndex) === undefined ? undefined : italics.get(styleIndex) ? "italic" : "normal", textTransform: textCases?.get(styleIndex) === undefined ? undefined : textCases.get(styleIndex),
            textDecoration: underlines?.get(styleIndex) === undefined ? undefined : underlines.get(styleIndex) ? "underline" : "none", transform: c.dy || c.sc !== 1 || c.sy !== 1 ? `translateY(${c.dy}em) scale(${c.sc}, ${c.sc * c.sy})` : undefined, filter: [c.blur ? `blur(${c.blur.toFixed(3)}em)` : "", blurs?.get(styleIndex) ? `blur(${blurs.get(styleIndex)}px)` : ""].filter(Boolean).join(" ") || undefined }}>{caseOfText(c.ch, textCases?.get(styleIndex) ?? item.textCase)}</span>
        );
      })}
    </span>
  );
}
function caseOfText(t: string, c?: string) {
  if (c === "uppercase") return t.toUpperCase();
  if (c === "lowercase") return t.toLowerCase();
  if (c === "capitalize") return t.replace(/\b\p{L}/gu, (m) => m.toUpperCase());
  return t;
}

/** The current frame of a video, as an image (for video showing through text). */
function useVideoFrame(src: string | undefined, item: Item, time: number): { url: string; w: number; h: number } | undefined {
  const url = useMediaURL(src);
  const [frame, setFrame] = useState<{ url: string; w: number; h: number }>();
  const v = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (!url) return;
    const el = document.createElement("video"); el.muted = true; el.playsInline = true; el.preload = "metadata"; el.src = url; v.current = el;
    return () => { el.removeAttribute("src"); el.load(); v.current = null; };
  }, [url]);
  useEffect(() => {
    // the video engine: the exact frame, no seeking
    let live = true;
    const want0 = Math.max(0, time - item.start);
    const viaEngine = videoSource(src).then(async (s) => {
      if (!s) return false;
      const f = await s.frameAt(want0 % (s.dur || 1e9), 640);
      if (!f || !live) return true;
      const c = document.createElement("canvas"); c.width = f.w; c.height = f.h;
      c.getContext("2d")!.drawImage(f.img, 0, 0);
      try { setFrame({ url: c.toDataURL("image/jpeg", 0.8), w: f.w, h: f.h }); } catch { /* not ready */ }
      return true;
    });
    const el = v.current;
    if (!el || !url) return () => { live = false; };
    const want = Math.max(0, time - item.start) % (el.duration || 1e9);
    const grab = () => {
      const w = Math.min(640, el.videoWidth || 640), h = Math.round((w * (el.videoHeight || 360)) / (el.videoWidth || 640));
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      c.getContext("2d")!.drawImage(el, 0, 0, w, h);
      try { setFrame({ url: c.toDataURL("image/jpeg", 0.8), w, h }); } catch { /* not ready */ }
    };
    const viaElement = () => {
      if (!live) return;
      if (Math.abs(el.currentTime - want) < 0.03 && el.readyState >= 2) { grab(); return; }
      el.addEventListener("seeked", grab, { once: true });
      if (el.readyState >= 1) el.currentTime = want; else el.addEventListener("loadedmetadata", () => { el.currentTime = want; }, { once: true });
    };
    viaEngine.then((ok) => { if (!ok) viaElement(); });
    return () => { live = false; el.removeEventListener("seeked", grab); };
  }, [time, url, item.start]);
  return frame;
}

/** The outline of a plain rectangle, circle or star, as a path (for borders that draw on). */
function borderD(it: Item): string {
  const w = it.w, h = it.h;
  if (it.kind === "ellipse") return `M${w / 2} 0A${w / 2} ${h / 2} 0 1 1 ${w / 2 - 0.01} 0Z`;
  if (it.kind === "star") return STAR.replace(/^polygon\(|\)$/g, "").split(",").map((pp, i) => { const [x, y] = pp.trim().split(" ").map(parseFloat); return `${i ? "L" : "M"}${(x / 100) * w} ${(y / 100) * h}`; }).join("") + "Z";
  const r = Math.min(it.radius ?? 0, w / 2, h / 2);
  return `M${r} 0H${w - r}A${r} ${r} 0 0 1 ${w} ${r}V${h - r}A${r} ${r} 0 0 1 ${w - r} ${h}H${r}A${r} ${r} 0 0 1 0 ${h - r}V${r}A${r} ${r} 0 0 1 ${r} 0Z`;
}

type ItemViewProps = { item: Item; s: ItemState; editing: boolean; cropping: boolean; local?: number; extra?: React.CSSProperties; selected?: boolean };

function ItemView(props: ItemViewProps) {
  const { s } = props;
  return <>
    {!!s.whiteFlash && <WhiteFlashFilter id={props.item.id} color={s.whiteFlashColor ?? "#ffffff"} />}
    {!!s.whiteFlashGlow && <FlashGlowFilter id={props.item.id} width={props.item.w} height={props.item.h} radius={16} color={s.whiteFlashColor ?? "#ffffff"} />}
    {!s.whiteFlashActive && <ItemContents {...props} />}
    {!!s.whiteFlash && <ItemContents {...props} editing={false} flashOverlay />}
    {!!s.whiteFlashGlow && <ItemContents {...props} editing={false} glowOverlay />}
  </>;
}

function WhiteFlashFilter({ id, color }: { id: string; color: string }) {
  return <svg aria-hidden="true" style={{ position: "absolute", width: 0, height: 0, overflow: "hidden" }}>
    <defs><filter id={`white-flash-${id}`} colorInterpolationFilters="sRGB"><feFlood floodColor={color} result="flash" /><feComposite in="flash" in2="SourceAlpha" operator="in" /></filter></defs>
  </svg>;
}

function FlashGlowFilter({ id, width, height, radius, color }: { id: string; width: number; height: number; radius: number; color: string }) {
  const margin = radius * 4;
  return <svg aria-hidden="true" style={{ position: "absolute", width: 0, height: 0, overflow: "hidden" }}>
    <defs><filter id={`glow-flash-${id}`} filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" x={-margin} y={-margin} width={width + margin * 2} height={height + margin * 2} colorInterpolationFilters="sRGB">
      <feMorphology in="SourceAlpha" operator="dilate" radius={Math.max(1, radius * 0.3)} result="expanded" />
      <feGaussianBlur in="expanded" stdDeviation={Math.max(1, radius * 0.55)} result="soft" />
      <feFlood floodColor={color} result="color" />
      <feComposite in="color" in2="soft" operator="in" result="coloredGlow" />
      <feComposite in="coloredGlow" in2="SourceAlpha" operator="out" />
    </filter></defs>
  </svg>;
}

function ItemContents({ item: raw, s, editing, cropping, local = 0, extra, selected, flashOverlay = false, glowOverlay = false }: ItemViewProps & { flashOverlay?: boolean; glowOverlay?: boolean }) {
  const textEditorRef = useRef<HTMLSpanElement>(null);
  const textEditSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const textSelection = useStore((state) => state.ui.textSelection);
  const selectedChars = textSelection?.itemId === raw.id ? { start: textSelection.start, end: textSelection.end } : null;
  useEffect(() => { textEditSelectionRef.current = null; }, [editing, raw.id]);
  useLayoutEffect(() => {
    const editor = textEditorRef.current;
    if (!editing || !editor || document.activeElement === editor) return;
    editor.focus();
    document.getSelection()?.selectAllChildren(editor);
  }, [editing, raw.id]);
  const videoFrame = useVideoFrame(raw.kind === "text" && raw.textFill?.kind === "video" ? raw.textFill.src : undefined, raw, raw.start + local);
  const imgSize = useImageSize(raw.kind === "text" && raw.textFill?.kind === "image" ? raw.textFill.url : undefined);
  // look and text as they are at this moment (they can have keyframes)
  const tx = textShown(raw, local);
  const item: Item = resolveItem(raw, local);
  const keyedMedia = resolveItemFx(item, local)?.some((f) => f.amount > 0 && (f.kind === "chroma" || f.kind === "lumakey")) ?? false;
  const mediaTarget = { itemId: item.id, w: item.w, h: item.h, mode: "editor" as const };
  const mediaFilter = ["image", "video"].includes(item.kind) ? mediaLooksFilter(item.mediaLooks, local, mediaTarget) : undefined;
  const letters = letterColors(raw, local);
  const letterSizes = letterFontSizes(raw, local);
  const fonts = letterFonts(raw, local);
  const letterSpacings = letterLetterSpacings(raw, local);
  const lineHeights = letterLineHeights(raw, local);
  const opacities = letterOpacities(raw, local);
  const blurs = letterBlurs(raw, local);
  const textCases = letterTextCases(raw, local);
  const underlines = letterUnderlines(raw, local);
  const weights = letterWeights(raw, local);
  const italics = letterItalics(raw, local);
  const wordSpacings = letterWordSpacings(raw, local);
  const { edit, setUI } = useStore.getState();
  const wipe = s.wipe;
  const wipeMask = wipe && (() => {
    const [x, y, w, h] = wipeArea(wipe);
    const start = (wipe.direction === "left" ? x : wipe.direction === "up" ? y : wipe.direction === "down" ? y : x) * 100;
    const span = (wipe.direction === "left" || wipe.direction === "right" ? w : h) * 100;
    const end = start + span;
    const to = wipe.direction === "left" ? "left" : wipe.direction === "right" ? "right" : wipe.direction === "up" ? "top" : "bottom";
    return wipe.out
      ? `linear-gradient(to ${to}, transparent ${start}%, #000 ${start}%, #000 ${end}%, transparent ${end}%)`
      : `linear-gradient(to ${to}, #000 0%, #000 ${end}%, transparent ${end}%)`;
  })();
  const maskLayers = [wipeMask, extra?.maskImage].filter((mask): mask is string => typeof mask === "string");
  const combinedMask = maskLayers.length ? maskLayers.join(", ") : undefined;
  const glass = resolveItemFx(item, local)?.find((f) => f.kind === "glass" && !f.off);
  const glassAmount = glass?.amount ?? 0;
  const glassLens = glassAmount > 0 && ["shape", "rect", "ellipse", "star", "text"].includes(item.kind);
  // corner pin: the item warps in perspective onto its four corners (applied in its own frame, before it turns)
  const pinH = raw.kind === "line" || raw.kind === "motion" || (raw.pinMode === "shape" && RESHAPABLE(raw)) ? null : pinHAt(raw, local);
  const style: React.CSSProperties = {
    left: s.x - item.w / 2, top: s.y - item.h / 2, width: item.w, height: item.h,
    borderRadius: item.kind === "rect" || item.kind === "image" || item.kind === "video"
      ? Math.min(item.radius ?? 0, item.w / 2, item.h / 2)
      : undefined,
    // flat items get a 2D transform (and no 3D layer), so their edges stay crisp however big they get
    transform: (isFlat(s) ? `rotate(${s.rz}deg) scale(${s.scale})` : xf(s)) +
      (item.mirrorX && !isPinned(raw) ? " scaleX(-1)" : "") + (item.mirrorY && !isPinned(raw) ? " scaleY(-1)" : "") +
      (pinH ? ` ${pinCSS(pinH)}` : ""), opacity: glassLens && item.kind === "text" ? 0 : s.opacity,
    ...(isFlat(s) ? { transformStyle: "flat", ["--bf" as string]: "visible", ["--backd" as string]: "none" } : {}),
    filter: [item.fx?.some((f) => !f.off && (f.amount > 0 || f.keys?.some((k) => k.v > 0))) ? `url(#fxi-${item.id})` : "", lookFilter(item), mediaFilter, s.blur ? `blur(${s.blur}px)` : "", flashOverlay ? `url(#white-flash-${item.id})` : glowOverlay ? `url(#glow-flash-${item.id})` : ""].filter(Boolean).join(" ") || undefined, mixBlendMode: item.blend && item.blend !== "normal" ? item.blend : undefined,
    ...extra,
    ...(flashOverlay ? { opacity: (typeof extra?.opacity === "number" ? extra.opacity : s.opacity) * (s.whiteFlash ?? 0), mixBlendMode: "normal" as const, pointerEvents: "none" as const } : {}),
    ...(glowOverlay ? { opacity: (typeof extra?.opacity === "number" ? extra.opacity : s.opacity) * (s.whiteFlashGlow ?? 0), mixBlendMode: "normal" as const, pointerEvents: "none" as const } : {}),
    ...(wipeMask ? {
      maskImage: combinedMask,
      WebkitMaskImage: combinedMask,
      ...(maskLayers.length > 1 ? { maskComposite: "intersect" as const, WebkitMaskComposite: "source-in" as const } : {}),
    } : {}),
  };
  if (item.kind === "model") return <ModelItemView item={raw} state={s} style={{ ...style, borderRadius: 0 }} selected={selected} />;
  if (item.kind === "text") {
    const align = item.align ?? "left";
    const grad = item.textGradient;
    const mediaBg = item.textFill?.kind === "image" && item.textFill.url ? `url("${item.textFill.url}")` : item.textFill?.kind === "video" && videoFrame ? `url(${videoFrame.url})` : undefined;
    // the picture's own size (to fit it like "cover" when each letter carries its own slice)
    const mediaNat = item.textFill?.kind === "video" ? (videoFrame ? { w: videoFrame.w, h: videoFrame.h } : undefined) : imgSize;
    const letterFill = textAnimOf(item) && (mediaBg || grad) ? { image: mediaBg ?? `linear-gradient(${grad!.angle}deg, ${grad!.from}, ${grad!.to})`, nat: mediaBg ? mediaNat : undefined, zoom: item.textFill?.zoom ?? 1 } : undefined;
    const shadows = [
      grad || item.textFill ? undefined : extrusion(item, item.look?.extrude ?? 0, item.color ?? "#111"),
      !grad && !item.textFill && item.textShadow ? `${item.textShadow.x}px ${item.textShadow.y}px ${item.textShadow.blur}px ${item.textShadow.color}` : undefined,
    ].filter(Boolean).join(",");
    const box: React.CSSProperties = {
      width: item.wrap ? item.w : "max-content",
      padding: item.textBg ? item.textPad ?? 24 : 0, borderRadius: item.radius ?? 0,
      background: item.textBg ? `color-mix(in srgb, ${item.textBg} ${Math.round((item.bgOpacity ?? 1) * 100)}%, transparent)` : undefined,
      textAlign: align,
      filter: grad && item.textShadow ? `drop-shadow(${item.textShadow.x}px ${item.textShadow.y}px ${item.textShadow.blur / 2}px ${item.textShadow.color})` : undefined,
    };
    const span: React.CSSProperties = {
      fontSize: item.fontSize, fontWeight: item.fontWeight ?? 800,
      fontFamily: item.fontFamily ? `"${item.fontFamily}", var(--sans)` : "var(--sans)",
      fontStyle: item.italic ? "italic" : undefined, textDecoration: item.underline ? "underline" : undefined,
      letterSpacing: `${item.letterSpacing ?? -0.04}em`, wordSpacing: item.wordSpacing ? `${item.wordSpacing}em` : undefined,
      lineHeight: item.lineHeight ?? 0.9,
      textTransform: item.textCase && item.textCase !== "none" ? item.textCase : undefined,
      whiteSpace: item.wrap ? "pre-wrap" : "pre", overflowWrap: item.wrap ? "break-word" : undefined,
      color: grad || mediaBg ? "transparent" : item.color,
      // separate background settings (a "background" shorthand would reset the clip to the whole box whenever it changes, e.g. every video frame)
      backgroundImage: letterFill ? undefined : mediaBg ?? (grad ? `linear-gradient(${grad.angle}deg, ${grad.from}, ${grad.to})` : undefined),
      backgroundSize: mediaBg ? ((item.textFill?.zoom ?? 1) > 1.001 ? `${Math.round((item.textFill?.zoom ?? 1) * 100)}% auto` : "cover") : undefined,
      backgroundPosition: mediaBg ? "center" : undefined, backgroundRepeat: mediaBg ? "no-repeat" : undefined,
      WebkitBackgroundClip: grad || mediaBg ? "text" : undefined, backgroundClip: grad || mediaBg ? "text" : undefined,
      textShadow: shadows || undefined,
      WebkitTextStroke: item.stroke?.width ? `${item.stroke.width}px ${item.stroke.color}` : undefined,
      display: "block",
    };
    return (
      <div className="obj" data-id={item.id} style={style} onDoubleClick={() => setUI({ editingText: item.id })}>
        <div className="tbox" style={box}>
          {editing ? (
            <span
              className="tspan editing" contentEditable suppressContentEditableWarning style={span}
              ref={textEditorRef}
              onPointerDown={(e) => e.stopPropagation()}
              onBeforeInput={(e) => {
                const selection = document.getSelection();
                if (!selection || selection.isCollapsed || !selection.rangeCount
                  || !e.currentTarget.contains(selection.anchorNode) || !e.currentTarget.contains(selection.focusNode)) return;
                const range = selection.getRangeAt(0), before = document.createRange();
                before.selectNodeContents(e.currentTarget);
                before.setEnd(range.startContainer, range.startOffset);
                const start = before.toString().length;
                textEditSelectionRef.current = { start, end: start + range.toString().length };
              }}
              onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) (e.target as HTMLElement).blur(); }}
              onBlur={(e) => {
                const text = e.currentTarget.innerText.replace(/\n$/, "");
                if (text !== item.text) edit((dd) => { setText(dd.items.find((x) => x.id === item.id)!, useStore.getState().t, text, 0.02, textEditSelectionRef.current ?? undefined); });
                textEditSelectionRef.current = null;
                if (!(e.relatedTarget as HTMLElement | null)?.closest(".pop, .cmenu, .fbar, .pmenu")) setUI({ textSelection: null });
                setUI({ editingText: null });
              }}
            >{item.text}</span>
          ) : <span className="tspan" style={span}>{tx.morph ? <MorphText item={item} tx={tx} colors={letters} sizes={letterSizes} fonts={fonts} letterSpacings={letterSpacings} lineHeights={lineHeights} opacities={opacities} blurs={blurs} textCases={textCases} underlines={underlines} weights={weights} italics={italics} wordSpacings={wordSpacings} selected={selectedChars} /> : textAnimOf(item) ? <AnimatedText item={item} text={revealed(item.text ?? "", s.reveal)} local={local} colors={letters} sizes={letterSizes} fonts={fonts} letterSpacings={letterSpacings} lineHeights={lineHeights} opacities={opacities} blurs={blurs} textCases={textCases} underlines={underlines} weights={weights} italics={italics} wordSpacings={wordSpacings} selected={selectedChars} fill={letterFill} /> : letters || letterSizes || fonts || letterSpacings || lineHeights || opacities || blurs || textCases || underlines || weights || italics || wordSpacings || selectedChars ? <ColoredText text={revealed(item.text ?? "", s.reveal)} colors={letters} sizes={letterSizes} fonts={fonts} letterSpacings={letterSpacings} lineHeights={lineHeights} opacities={opacities} blurs={blurs} textCases={textCases} underlines={underlines} weights={weights} italics={italics} wordSpacings={wordSpacings} selected={selectedChars} /> : revealed(item.text ?? "", s.reveal) || " "}</span>}
        </div>
      </div>
    );
  }
  if (item.kind === "video") {
    return (
      <div className="obj" data-id={item.id} style={style}>
        <div className="face" style={{ background: keyedMedia ? "transparent" : "#000", overflow: "hidden" }}>
          <VideoFace item={item} time={item.start + local} />
          <MediaLookOverlays item={item} local={local} showOverlays={!keyedMedia && !flashOverlay && !glowOverlay} />
        </div>
        <div className="face back" />
      </div>
    );
  }
  if (item.kind === "chart") return <div className="obj" data-id={item.id} style={{ ...style, borderRadius: 0 }}><ChartView item={item} local={local} /></div>;
  if (item.kind === "particles") return <div className="obj" data-id={item.id} style={{ ...style, borderRadius: 0 }}><ParticlesView item={item} local={local} /></div>;
  if (item.kind === "bento") return <div className="obj" data-id={item.id} style={{ ...style, borderRadius: 0 }}><BentoView item={item} local={local} draw={s.draw} directions={{
    horizontal: item.anim?.in?.drawHorizontal ?? "leftToRight",
    vertical: item.anim?.in?.drawVertical ?? "topToBottom",
  }} /></div>;
  if (item.kind === "camera") return <div className="obj camframe" data-id={item.id} style={{ ...style, borderRadius: 0 }}><span>Camera</span></div>;
  if (item.kind === "line" && item.line) {
    return <div className="obj" data-id={item.id} style={{ ...style, borderRadius: 0 }}><LineSvg item={item} draw={s.draw} /></div>;
  }
  // corner pin, Reshape mode: the outline and its border redrawn to the corners (the face covers the new outline's box)
  const rsh = reshapeOutline(raw, raw.start + local);
  if (rsh) {
    const xs = rsh.map((q) => q[0]), ys = rsh.map((q) => q[1]);
    const bx = Math.min(...xs), by = Math.min(...ys), bw = Math.max(1, Math.max(...xs) - bx), bh = Math.max(1, Math.max(...ys) - by);
    const dl = rsh.map(([px, py], i) => `${i ? "L" : "M"}${(px - bx).toFixed(2)} ${(py - by).toFixed(2)}`).join("") + "Z";
    const img = item.fill.startsWith("url(");
    return (
      <div className="obj" data-id={item.id} style={{ ...style, borderRadius: 0 }}>
        <div className="face" style={{ left: bx, top: by, width: bw, height: bh, right: "auto", bottom: "auto", borderRadius: 0, background: item.fill, backgroundSize: img ? item.fit ?? "cover" : undefined, backgroundRepeat: "no-repeat", backgroundPosition: "center", ...shapeMaskCss(dl, bw, bh) }}>
          {img && <MediaLookOverlays item={item} local={local} showOverlays={!keyedMedia && !flashOverlay && !glowOverlay} />}
          {item.stroke?.width ? (
            <svg className="sstroke" viewBox={`0 0 ${bw} ${bh}`} preserveAspectRatio="none"><path d={dl} fill="none" stroke={item.stroke.color} strokeWidth={item.stroke.width * 2} strokeLinejoin="round" /></svg>
          ) : null}
        </div>
      </div>
    );
  }

  const sd = item.kind === "shape" ? itemShapeD(raw, local, item.w, item.h) : null;
  // a border can draw itself on (Fill › Border › Draw)
  const lk = lookAt(raw, local), borderDraw = lk.draw ?? 1, borderFrom = lk.drawStart ?? 0;
  const hol = hollowParts(raw, local);
  const cut = hol ? hollowMaskCss(hol.outer, hol.inner, hol.t, item.w, item.h) : sd ? shapeMaskCss(sd.d, item.w, item.h, sd.evenodd) : item.kind === "star" ? shapeMaskCss(starD(item.w, item.h), item.w, item.h) : undefined;
  if (sd || hol) style.borderRadius = 0;
  const isImg = item.fill.startsWith("url(");
  const imgLayer: React.CSSProperties = {
    position: "absolute", inset: 0, background: item.fill, backgroundSize: item.fit ?? "cover", backgroundRepeat: "no-repeat", backgroundPosition: "center",
    transform: `translate(${item.imgX ?? 0}%, ${item.imgY ?? 0}%) scale(${item.imgZoom ?? 1})`,
  };
  return (
    <div className="obj" data-id={item.id} style={style}>
      {cropping && isImg && <div className="imgghost" style={imgLayer} />}
      <div className="face" style={{ background: glassLens ? "transparent" : isImg ? "transparent" : item.fill, backgroundSize: item.fit ?? "cover", backgroundRepeat: "no-repeat", backgroundPosition: "center", ...cut, outline: item.stroke?.width && !sd && !hol && borderDraw >= 0.999 && borderFrom <= 0.001 ? `${item.stroke.width}px solid ${item.stroke.color}` : undefined, outlineOffset: item.stroke?.width && !sd && !hol ? -item.stroke.width : undefined, boxShadow: extrusion(item, item.look?.extrude ?? 0, /^#/.test(item.fill) ? item.fill : "#555"), overflow: item.look?.extrude ? "visible" : undefined }}>
        {isImg && <div style={imgLayer} />}
        {item.kind === "image" && <MediaLookOverlays item={item} local={local} showOverlays={!keyedMedia && !flashOverlay && !glowOverlay} />}
        {item.stroke?.width && (sd || hol || borderDraw < 0.999 || borderFrom > 0.001) ? (
          <svg className="sstroke" viewBox={`0 0 ${item.w} ${item.h}`} preserveAspectRatio="none">
            <path d={hol ? hol.outer.d : sd ? sd.d : borderD(item)} fill="none" stroke={item.stroke.color} strokeWidth={item.stroke.width * 2} pathLength={1}
              strokeDasharray={borderDraw < 0.999 || borderFrom > 0.001 ? `${Math.max(0, borderDraw - borderFrom)} 2` : undefined} strokeDashoffset={borderFrom ? -borderFrom : undefined} />
            {/* a hollow item's border also runs round the hole */}
            {hol && <path d={hol.inner.d} transform={`translate(${hol.t} ${hol.t})`} fill="none" stroke={item.stroke.color} strokeWidth={item.stroke.width * 2} pathLength={1}
              strokeDasharray={borderDraw < 0.999 || borderFrom > 0.001 ? `${Math.max(0, borderDraw - borderFrom)} 2` : undefined} strokeDashoffset={borderFrom ? -borderFrom : undefined} />}
          </svg>
        ) : null}
        {item.kind === "image" && item.fill.startsWith("linear") && <Mountains />}
        {item.kind === "ellipse" && item.fill.startsWith("linear") && <Mountains sun />}
        {item.text && (
          <div className="txt" style={{ justifyContent: "center", fontSize: item.fontSize, color: item.color, fontFamily: "var(--mono)", fontWeight: item.fontWeight ?? 600, letterSpacing: 0 }}>{item.text}</div>
        )}
      </div>
      <div className="face back" style={cut} />
    </div>
  );
}

/**
 * While picking an In / Out / Throughout preset, that item plays it on a loop on the canvas
 * (the playhead doesn't move). Returns the time to draw the item at, or null.
 */
function useAnimPreview(project: Project): { itemId: string; t: number; label: string } | null {
  const pv = useStore((s) => s.ui.animPreview);
  const playing = useStore((s) => s.playing);
  const realT = useStore((s) => s.t);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!pv || playing) return;
    let raf = 0; const t0 = performance.now();
    const tick = (n: number) => { setNow((n - t0) / 1000); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [pv?.itemId, pv?.slot, playing]);
  if (!pv || playing) return null;
  const it = project.items.find((i) => i.id === pv.itemId);
  const a = it?.anim;
  if (!it || (!a && !it.textAnim)) return null;
  const life = it.end - it.start;
  const slot = pv.slot === "tin" ? "in" : pv.slot === "tout" ? "out" : pv.slot === "tloop" ? "loop" : pv.slot;
  if (slot === "in" && a?.in) {
    const at = Math.min(a.in.at ?? 0, Math.max(0, life - a.in.dur)), lead = Math.min(at, 0.3);
    const cyc = lead + a.in.dur + 0.9, ph = now % cyc;
    return { itemId: it.id, t: it.start + Math.min(at - lead + ph, life - 0.001), label: `In · ${a.in.dur.toFixed(2)}s` };
  }

  if (slot === "out" && a?.out) {
    const lead = 0.5, end = it.end - (a.out.at ?? 0), cyc = lead + a.out.dur + 0.6, ph = now % cyc;
    return { itemId: it.id, t: Math.min(end - a.out.dur - lead + ph, it.end - 0.001), label: `Out · ${a.out.dur.toFixed(2)}s` };
  }
  if (slot === "loop" && a?.loop) {
    const base = Math.min(Math.max(realT, it.start + (a.in ? (a.in.at ?? 0) + a.in.dur : 0)), it.end - (a.out ? (a.out.at ?? 0) + a.out.dur : 0) - 0.01);
    return { itemId: it.id, t: base + (now % 4), label: "Throughout" };
  }
  return null;
}

/** Keep an actively edited blob moving in the canvas without advancing the project playhead. */
function useBlobPreview(project: Project): { itemId: string; t: number } | null {
  const selected = useStore((s) => s.selected);
  const panel = useStore((s) => s.ui.panel);
  const playing = useStore((s) => s.playing);
  const t = useStore((s) => s.t);
  const item = project.items.find((i) => i.id === selected);
  const isEditing = panel?.itemId === selected && (
    (item?.kind === "shape" && panel.section === "shape") ||
    (item?.kind === "bento" && panel.section === "bento")
  );
  const shapes = item?.kind === "shape"
    ? [shapeAt(item, t - item.start).spec]
    : item?.kind === "bento" ? bentoAt(item, t - item.start).regions.map((region) => region.shape) : [];
  const moving = shapes.some((shape) => shape.type === "blob" && (shape.motion ?? 0.04) > 0 && (shape.speed ?? 0.35) > 0);
  const enabled = !!selected && !!isEditing && moving && !playing;
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    setNow(0);
    let raf = 0, last = 0;
    const start = performance.now();
    const tick = (frame: number) => {
      if (frame - last >= 1000 / 30) { setNow((frame - start) / 1000); last = frame; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [enabled, selected, t, playing]);
  return enabled && selected ? { itemId: selected, t: t + now } : null;
}

/** A screen look drawn over the canvas, with its settings (sizes are in video px; k = video px → screen px). */
function fxStyle(f: SceneEffect, k: number, t: number): React.CSSProperties {
  const op = f.kind === "grain" ? f.amount : Math.min(1, f.amount * 1.5);
  if (f.kind === "grain") {
    const size = fxOpt<number>(f, "size"), speed = fxOpt<number>(f, "speed");
    return { opacity: op, backgroundSize: `${870 * size * k}px`, animation: speed > 0 ? `mo-grain ${6 / speed}s steps(1) infinite` : "none" };
  }
  if (f.kind === "vhs") {
    const sp = fxOpt<number>(f, "spacing") * k, th = Math.min(fxOpt<number>(f, "thickness"), fxOpt<number>(f, "spacing")) * k;
    const c = hexA(fxOpt<string>(f, "color"), fxOpt<number>(f, "darkness"));
    return { opacity: op, background: `repeating-linear-gradient(${fxOpt<number>(f, "angle")}deg, ${c} 0 ${th}px, transparent ${th}px ${sp}px)`, backgroundPosition: `0 ${(t * fxOpt<number>(f, "scroll") * k) % sp}px` };
  }
  if (f.kind === "vignette") {
    return { opacity: op, background: `radial-gradient(ellipse at center, transparent ${fxOpt<number>(f, "size")}%, ${hexA(fxOpt<string>(f, "color"), fxOpt<number>(f, "darkness"))} 100%)` };
  }
  if (f.kind === "lensBlur") {
    const m = `radial-gradient(ellipse 55% 50% at 50% 50%, transparent ${fxOpt<number>(f, "clear")}%, #000 100%)`;
    return { opacity: op, backdropFilter: `blur(${fxOpt<number>(f, "blur") * k}px)`, WebkitMaskImage: m, maskImage: m };
  }
  return { opacity: op };
}

function PaperFxOverlay({ effect, width, height, amount }: { effect: SceneEffect; width: number; height: number; amount: number }) {
  const reliefRef = useRef<HTMLCanvasElement>(null);
  const washRef = useRef<HTMLCanvasElement>(null);
  const optsKey = JSON.stringify(effect.opts ?? {});
  useLayoutEffect(() => {
    const texture = paperTextureCanvas(width, height, {
      seed: fxOpt<number>(effect, "seed"),
      base: fxOpt<string>(effect, "base"),
      tooth: fxOpt<number>(effect, "tooth"),
      scale: fxOpt<number>(effect, "scale"),
      fibers: fxOpt<number>(effect, "fibers"),
      speckle: fxOpt<number>(effect, "speckle"),
      mottle: fxOpt<number>(effect, "mottle"),
      light: fxOpt<number>(effect, "light"),
      strength: fxOpt<number>(effect, "strength"),
    });
    for (const canvas of [reliefRef.current, washRef.current]) {
      if (!canvas) continue;
      canvas.width = texture.width;
      canvas.height = texture.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Could not create the paper overlay canvas context.");
      ctx.drawImage(texture, 0, 0);
    }
  }, [width, height, optsKey]);

  const opacity = Math.max(0, Math.min(1, amount));
  return <>
    <canvas ref={reliefRef} className="fx paper soft" style={{ opacity }} />
    <canvas ref={washRef} className="fx paper wash" style={{ opacity: opacity * PAPER_WASH_OPACITY }} />
  </>;
}

/** Board view: a locked item drawn clipped to its canvas card. */
function BoardClip({ children }: { children?: React.ReactNode }) {
  return <div className="bclip">{children}</div>;
}

function lineD(pts: [number, number][]) {
  return pts.map((p, i) => `${i ? "L" : "M"}${p[0]} ${p[1]}`).join("");
}

/** A drawn line: dashed or dotted, with arrowheads, drawn on as "draw" goes from 0 to 1. */
function LineSvg({ item, draw }: { item: Item; draw?: number }) {
  const l = item.line!;
  const toPx = ([u, v]: [number, number]) => [(u + 0.5) * item.w, (v + 0.5) * item.h] as [number, number];
  const px = lineShape(l.pts.map(toPx), l.ctrl?.map((c) => (c ? [toPx(c[0]), toPx(c[1])] : null)), l.round ?? 0);
  const drawStart = draw == null ? item.look?.drawStart ?? 0 : 0;
  const drawEnd = draw ?? item.look?.draw ?? 1;
  const pts = subLine(px, drawStart, Math.max(0, Math.min(1, drawEnd)));
  const dash = dashArray(l);
  const pointed = l.cap === "point" ? taperedEnds(pts, l.width) : { body: pts, tips: [] as [number, number][][] };
  const d = lineD(pointed.body), cap = l.cap === "point" ? "butt" : l.cap;
  const antsPattern = dash.length ? dash : [Math.max(2, l.width * 4), Math.max(2, l.width * 4)];
  const antsPeriod = antsPattern.reduce((sum, value) => sum + value, 0);
  const antsSpeed = Math.min(3, Math.max(0.25, l.marchingSpeed ?? 1));
  return (
    <svg className="lsvg" width={item.w} height={item.h} style={{ overflow: "visible" }}>
      {pointed.body.length > 1 && (l.marchingAnts ? <>
        <path className="lineants" d={d} fill="none" stroke={l.color} strokeWidth={l.width} strokeLinecap={l.dash === "dot" ? "round" : "butt"} strokeLinejoin="round"
          strokeDasharray={antsPattern.join(" ")} style={{ ["--ants-shift" as string]: `${-antsPeriod}px`, animationDuration: `${0.6 / antsSpeed}s` }} />
      </> : <path d={d} fill="none" stroke={l.color} strokeWidth={l.width}
        strokeLinecap={l.dash === "dot" ? "round" : cap} strokeLinejoin="round" strokeDasharray={dash.length ? dash.join(" ") : undefined} />)}
      {pointed.tips.map((tip, i) => <polygon key={`tip-${i}`} points={tip.map((p) => p.join(",")).join(" ")} fill={l.color} />)}
      {arrowHeads(pts, l).map((tri, i) => <polygon key={i} points={tri.map((p) => p.join(",")).join(" ")} fill={l.color} />)}
    </svg>
  );
}

/** Typewriter: show only the first share of the characters. */
function revealed(text: string, r: number | undefined) {
  if (r == null || r >= 1) return text;
  return text.slice(0, Math.floor([...text].length * Math.max(0, r)));
}

/** Placeholder art for the demo's built-in images, until real images are placed. */
function Mountains({ sun }: { sun?: boolean }) {
  return (
    <>
      {sun && <div style={{ position: "absolute", width: "22%", aspectRatio: "1", borderRadius: "50%", background: "#FFF1C9", left: "56%", top: "26%", boxShadow: "0 0 80px 20px rgba(255,220,150,.6)" }} />}
      <div style={{ position: "absolute", inset: 0, background: sun ? "#2A2347" : "#0F1736", clipPath: "polygon(0 74%,18% 56%,30% 68%,48% 44%,64% 64%,78% 52%,100% 70%,100% 100%,0 100%)" }} />
    </>
  );
}

const previewObjectIds = new WeakMap<object, number>();
let nextPreviewObjectId = 1;
function previewObjectId(value: object) {
  let id = previewObjectIds.get(value);
  if (!id) { id = nextPreviewObjectId++; previewObjectIds.set(value, id); }
  return id;
}

function LiveGlassOverlay({ project, sourceProject, t, k, item }: { project: Project; sourceProject: Project; t: number; k: number; item: Item }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const queueRef = useRef<(scene: boolean) => void>(() => {});
  const latest = useRef({ project, t, k, item });
  latest.current = { project, t, k, item };
  const ordered = [...project.items]
    .filter((it) => it.kind !== "audio" && it.kind !== "motion" && it.kind !== "camera" && it.kind !== "effect" && !itemHidden(project, it))
    .sort(stackCompare(project, t));
  const itemIndex = ordered.findIndex((it) => it.id === item.id);
  const lowerItems = itemIndex < 0 ? [] : ordered.slice(0, itemIndex);
  const sourceSignature = [
    sourceProject.width, sourceProject.height, sourceProject.background, previewObjectId(sourceProject.tracks),
    sourceProject.backgrounds ? previewObjectId(sourceProject.backgrounds) : 0,
    ...sourceProject.tracks.map(previewObjectId),
    ...lowerItems.map(previewObjectId),
  ].join(":");
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = Math.max(2, Math.round(project.width * k));
    const height = Math.max(2, Math.round(project.height * k));
    const sceneCanvas = document.createElement("canvas");
    sceneCanvas.width = width;
    sceneCanvas.height = height;
    let maskCanvas: HTMLCanvasElement | undefined;
    let maskSignature = "";
    let renderer: GlassCompositor;
    try {
      renderer = new GlassCompositor(canvas);
    } catch (error) {
      console.error("Could not initialize the Liquid Glass GPU preview.", error);
      return;
    }
    let disposed = false, running = false, pending = false;
    let pendingScene = false, sceneReady = false;
    let session: RenderSession | null = null;
    let renderTask: Promise<void> = Promise.resolve();
    const queue = (scene: boolean) => {
      pending = true;
      pendingScene ||= scene;
      if (running || !session || disposed) return;
      running = true;
      renderTask = (async () => {
        while (pending && !disposed && session) {
          pending = false;
          const redrawScene = pendingScene || !sceneReady;
          pendingScene = false;
          let current = latest.current;
          if (redrawScene) {
            const visibleItems = current.project.items
              .filter((it) => it.kind !== "audio" && it.kind !== "motion" && it.kind !== "camera" && it.kind !== "effect" && !itemHidden(current.project, it))
              .sort(stackCompare(current.project, current.t));
            const index = visibleItems.findIndex((it) => it.id === current.item.id);
            if (index < 0) continue;
            const lower = visibleItems.slice(0, index);
            const lowerProject = { ...current.project, items: lower, canvasFx: undefined, effects: [] };
            await renderFrame(sceneCanvas, lowerProject, current.t, session, false, true, true, false);
            sceneReady = true;
          }
          if (disposed) break;
          current = latest.current;
          const lowerProject = { ...current.project, canvasFx: undefined, effects: [] };
          const local = current.t - current.item.start;
          if (!glassAnalytic(current.item, local)) {
            maskCanvas ??= document.createElement("canvas");
            if (maskCanvas.width !== width || maskCanvas.height !== height) {
              maskCanvas.width = width;
              maskCanvas.height = height;
              maskSignature = "";
            }
            const state = itemState(current.project, current.item, current.t);
            const maskKey = [
              previewObjectId(current.item), state.x, state.y, state.scale, state.rz, current.item.w, current.item.h,
              current.item.kind === "text" ? current.t : "",
              current.item.kind === "shape" ? JSON.stringify(shapeAt(current.item, local)) : "",
            ].join(":");
            if (maskKey !== maskSignature) {
              const maskItem: Item = { ...current.item, fill: "#fff", color: "#fff", textFill: undefined, textGradient: undefined, textBg: undefined, textShadow: undefined, stroke: undefined, look: undefined, fx: undefined };
              await renderFrame(maskCanvas, { ...lowerProject, items: [maskItem] }, current.t, session, false, false, true, false);
              maskSignature = maskKey;
            }
            if (disposed) break;
          }
          applyGlassBelow(sceneCanvas, current.item, itemState(current.project, current.item, current.t), lowerProject, null, width / current.project.width, local, maskCanvas, renderer, redrawScene);
        }
      })().catch((error: unknown) => {
        if (!disposed) console.error("Could not render the Liquid Glass preview.", error);
      }).finally(() => {
        running = false;
        if (pending && !disposed) queue(pendingScene);
      });
    };
    queueRef.current = queue;
    prepare(project, width, height).then((prepared) => {
      if (disposed) { void closeSession(prepared); return; }
      session = prepared;
      queue(true);
    }).catch((error: unknown) => {
      if (!disposed) console.error("Could not prepare the Liquid Glass preview.", error);
    });
    return () => {
      disposed = true;
      pending = false;
      queueRef.current = () => {};
      void renderTask.then(async () => {
        if (session) await closeSession(session);
        renderer.dispose();
      });
    };
  }, [sourceSignature, k, item.id]);
  useEffect(() => { queueRef.current(true); }, [sourceSignature, t, k]);
  useEffect(() => { queueRef.current(false); }, [item]);
  return <canvas ref={canvasRef} aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }} />;
}

export function Viewer() {
  const rawProject = useStore((s) => s.project);
  const t = useStore((s) => s.t);
  const selected = useStore((s) => s.selected);
  const ui = useStore((s) => s.ui);
  const frameT = ui.trimPreview ?? t;
  const magic = ui.view !== "board" ? transitionAt(rawProject, frameT) : null;
  const project = magic?.kind === "magic" ? magicFrame(resolveScene(rawProject, frameT), magic, frameT, itemState) : resolveScene(rawProject, frameT);
  const { select, edit, checkpoint, setUI, toast } = useStore.getState();
  const viewerRef = useRef<HTMLElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [kFit, setK] = useState(0.3);
  // board mode: the preview is an endless plane with every canvas on it
  const board = ui.view === "board";
  const stacked = useStacked();
  const [cam, setCam] = useState<Cam | null>(null);
  const [wsize, setWsize] = useState({ w: 0, h: 0 });
  // edit view: zoomed in on the canvas with two fingers (1 = fit); x / y move it from the middle (screen px)
  const [vz, setVz] = useState({ z: 1, x: 0, y: 0 });
  const zoomed = !board && (vz.z !== 1 || vz.x !== 0 || vz.y !== 0);
  const k = board && cam ? cam.z : kFit * (board ? 1 : vz.z);
  useEffect(() => setVz({ z: 1, x: 0, y: 0 }), [rawProject.id, board]);
  const pinchRef = useRef<(d: PinchDetail) => void>(() => {});
  pinchRef.current = (d) => {
    const r = wrap.current?.getBoundingClientRect();
    if (!r) return;
    const mx = d.cx - r.left - r.width / 2, my = d.cy - r.top - r.height / 2;
    if (board && cam) {
      // the board: the point under the fingers stays under them while they move and spread
      const anchor = viewportPointAt(cam, { x: mx - d.dx + wsize.w / 2, y: my - d.dy + wsize.h / 2 }, wsize);
      const nz = Math.min(4, Math.max(0.02, cam.z * d.scale));
      const offset = viewportDeltaAt({ ...cam, z: nz }, mx, my);
      setCam({ ...cam, x: anchor.x - offset.x, y: anchor.y - offset.y, z: nz });
      return;
    }
    const handOn = !!useStore.getState().ui.hand;
    setVz((v) => {
      const nz = Math.min(8, Math.max(handOn ? 0.2 : 1, v.z * d.scale));
      if (!handOn && nz <= 1.02) return { z: 1, x: 0, y: 0 }; // back to fit
      const ox = mx - d.dx, oy = my - d.dy; // where the fingers were
      return { z: nz, x: mx - ((ox - v.x) * nz) / v.z, y: my - ((oy - v.y) * nz) / v.z };
    });
  };
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const on = (ev: Event) => pinchRef.current((ev as CustomEvent<PinchDetail>).detail);
    el.addEventListener("mo-pinch", on);
    // the mouse wheel zooms with the hand on (and with Ctrl, or a trackpad pinch, any time) around the pointer
    const wheel = (e: WheelEvent) => {
      if (useStore.getState().ui.view === "board") return;
      if (!useStore.getState().ui.hand && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      pinchRef.current({ dx: 0, dy: 0, scale: Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)), cx: e.clientX, cy: e.clientY });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => { el.removeEventListener("mo-pinch", on); el.removeEventListener("wheel", wheel); };
  }, []);
  /** Zoom by a step around the middle of the view (the hand's + and −). */
  const zoomStep = (f: number) => {
    const r = wrap.current?.getBoundingClientRect();
    if (r) pinchRef.current({ dx: 0, dy: 0, scale: f, cx: r.left + r.width / 2, cy: r.top + r.height / 2 });
  };
  /** The hand: dragging moves the view around (one finger or the mouse); two fingers still pinch. */
  const handDrag = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0 && e.button !== 1) return;
    e.preventDefault(); e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    el.classList.add("grabbing");
    let lx = e.clientX, ly = e.clientY;
    const mv = (ev: PointerEvent) => {
      const dx = ev.clientX - lx, dy = ev.clientY - ly; lx = ev.clientX; ly = ev.clientY;
      if (ui.view === "board") setCam((c) => { if (!c) return c; const delta = viewportDeltaAt(c, dx, dy); return { ...c, x: c.x - delta.x, y: c.y - delta.y }; });
      else setVz((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
    };
    const up = () => { el.classList.remove("grabbing"); removeEventListener("pointermove", mv); removeEventListener("pointerup", up); removeEventListener("pointercancel", up); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up); addEventListener("pointercancel", up);
  };
  const cvs = canvases(rawProject);
  const live = cvs.find((c) => frameT >= c.start && frameT < c.end) ?? cvs[cvs.length - 1];
  const lpos = boardPos(rawProject, live);
  const lscreen = cam ? boardPointAt(cam, lpos, wsize) : { x: 0, y: 0 };
  const pointerDelta = (dx: number, dy: number) => {
    if (!board) return { x: dx, y: dy };
    const a = (-(boardRotation(rawProject, live) + (cam?.rotation ?? 0)) * Math.PI) / 180;
    return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
  };
  const canvasScreen = (x: number, y: number) => {
    if (board && cam) {
      const r = wrap.current!.getBoundingClientRect(), p = canvasToBoard(rawProject, live, { x, y });
      const screen = boardPointAt(cam, p, wsize);
      return { x: r.left + screen.x, y: r.top + screen.y };
    }
    const r = stageRef.current!.getBoundingClientRect();
    return { x: r.left + x * k, y: r.top + y * k };
  };
  useEffect(() => {
    if (!board) { if (cam) setCam(null); return; }
    if (!cam && wsize.w > 0) setCam(fitCam(rawProject, wsize.w, wsize.h));
  }, [board, wsize.w, wsize.h]);
  // transitions between canvases (not on the board): the other side is a still frame
  const ts0 = !board ? transitionAt(rawProject, frameT) : null;
  const ts = ts0?.kind === "magic" ? null : ts0;
  const joins = !board ? cvs.slice(1).filter((c) => (c.trans?.dur ?? 0) > 0).flatMap((c) => [c.start - 1e-3, c.start]) : [];
  const stills = useStills(rawProject, joins);
  const boardBackgroundStills = useStills(rawProject, joins, true, false);
  const boardForegroundStills = useStills(rawProject, joins, false, true);
  const tl = ts ? transLayers(rawProject, ts) : null;
  const liveIsA = !!ts && frameT < ts.to.start;
  const layerCss = (L: Layer, base: number): React.CSSProperties => {
    const scale = base * L.scale, angle = (L.rotation * Math.PI) / 180;
    const cx = rawProject.width / 2, cy = rawProject.height / 2;
    const tx = L.x * base + cx * base - scale * (cx * Math.cos(angle) - cy * Math.sin(angle));
    const ty = L.y * base + cy * base - scale * (cx * Math.sin(angle) + cy * Math.cos(angle));
    return {
      transform: `translate(${tx}px, ${ty}px) scale(${scale}) rotate(${L.rotation}deg)`,
      opacity: L.opacity, filter: L.blur > 0.1 ? `blur(${(L.blur * base).toFixed(1)}px)` : undefined,
      clipPath: L.clip ? `inset(${L.clip[1] * 100}% ${(1 - L.clip[2]) * 100}% ${(1 - L.clip[3]) * 100}% ${L.clip[0] * 100}%)` : undefined,
    };
  };
  const snapT = ts ? Math.round((liveIsA ? ts.tB : ts.tA) * 1000) / 1000 : 0;
  const snapUrl = ts ? stills.get(snapT) : undefined;
  const boardBeforeT = ts?.kind === "board" ? Math.round((ts.to.start - 1e-3) * 1000) / 1000 : 0;
  const boardAfterT = ts?.kind === "board" ? Math.round(ts.to.start * 1000) / 1000 : 0;
  const boardBgA = ts?.kind === "board" ? boardBackgroundStills.get(boardBeforeT) : undefined;
  const boardBgB = ts?.kind === "board" ? boardBackgroundStills.get(boardAfterT) : undefined;
  const boardFgA = ts?.kind === "board" ? boardForegroundStills.get(boardBeforeT) : undefined;
  const boardFgB = ts?.kind === "board" ? boardForegroundStills.get(boardAfterT) : undefined;
  const boardTransitionReady = !!(ts?.kind === "board" && tl && boardBgA && boardBgB && boardFgA && boardFgB);
  const boardBackgroundBlend = ts?.kind === "board" ? Math.max(0, Math.min(1, (ts.p - 0.5) * 2)) : 0;
  const [guides, setGuides] = useState<{ v?: number; h?: number }>({});
  const [marquee, setMarquee] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  /** Items the box currently touches, outlined live while dragging. */
  const [mhits, setMhits] = useState<{ id: string; left: number; top: number; width: number; height: number }[]>([]);
  const orbit = ui.orbit, setOrbit = (on: boolean) => setUI({ orbit: on });
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === viewerRef.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  const toggleFullscreen = async () => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    try {
      if (document.fullscreenElement === viewer) await document.exitFullscreen();
      else await viewer.requestFullscreen();
    } catch {
      toast("Could not toggle fullscreen preview");
    }
  };

  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setK(Math.min(r.width / project.width, r.height / project.height));
      setWsize({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [project.width, project.height]);

  const items = drawOrder(project, frameT, selected, board ? live : undefined);
  const activeTrackFx = project.items.filter((it) => it.kind === "effect" && frameT >= it.start && frameT < it.end).flatMap((it) => resolveFx(it.fx, frameT - it.start) ?? []);
  // the camera: the view follows it (while you're adjusting the camera itself, you see its frame instead)
  const camNow = cameraAt(project, frameT);
  const vcam = camNow && camNow.id !== selected ? camNow : null;
  const camZoom = vcam ? 1 / vcam.scale : 1;
  const camCSS = vcam ? `rotate(${-vcam.rz}deg) scale(${camZoom}) translate(${project.width / 2 - vcam.x}px, ${project.height / 2 - vcam.y}px)` : "";
  // the canvas's own movement (camera, 3D view, looks like shake): items and their selection boxes both follow it
  const innerTransform = [camCSS, orbit ? "perspective(2400px) rotateY(-22deg) rotateX(10deg) scale(.82)" : "", looksTransform(project, frameT).transform ?? ""].join(" ").trim() || "none";
  const masks = maskItems(project);

  // text items size themselves to their content, so the selection box always fits the text
  useLayoutEffect(() => {
    const fixes: [string, number, number][] = [];
    for (const it of project.items) {
      if (it.kind !== "text") continue;
      const box = document.querySelector<HTMLElement>(`.obj[data-id="${it.id}"] .tbox`);
      if (!box) continue;
      const w = Math.round(box.offsetWidth), h = Math.round(box.offsetHeight);
      if ((!it.wrap && Math.abs(w - it.w) > 1) || Math.abs(h - it.h) > 1) fixes.push([it.id, it.wrap ? it.w : w, h]);
    }
    if (fixes.length) edit((p) => { for (const [id, w, h] of fixes) { const it = p.items.find((x) => x.id === id); if (it) { it.w = w; it.h = h; } } }, false);
  });
  const sel = project.items.find((i) => i.id === selected);
  const selState = sel ? (sel.onPath && sel.kind !== "text" ? onPathBox(project, sel, itemState(project, sel, frameT), pathPlace(project, sel, frameT))
    : sel.kind === "text" && sel.onPath ? onPathBox(project, sel, itemState(project, sel, frameT), pathGlyphs(project, resolveItem(sel, frameT - sel.start), frameT, appSans()))
    : sel.kind === "motion" ? (() => { const s0 = itemState(project, sel, frameT), lt = Math.min(Math.max(frameT - sel.start, 0), sel.end - sel.start), f = pathTransform(sel, lt), c = pathPivot(sel), q = f ? f(c) : c; return { ...s0, x: q[0], y: q[1] }; })()
    : itemState(project, sel, frameT)) : null;
  const preview = useAnimPreview(project);
  const blobPreview = useBlobPreview(project);
  // the box around a selected group, measured from its items on screen
  const selGroupTrack = ui.selGroup ? project.tracks.find((x) => x.id === ui.selGroup && x.kind === "group") : undefined;
  const [gbox, setGbox] = useState<{ l: number; t: number; w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const stage = wrap.current?.querySelector(".stage");
    let next: typeof gbox = null;
    if (selGroupTrack && stage) {
      const ids = new Set(itemsInGroup(project, selGroupTrack.id).map((i) => i.id));
      const sr = stage.getBoundingClientRect();
      let l = Infinity, tp = Infinity, r = -Infinity, b = -Infinity;
      stage.querySelectorAll<HTMLElement>(".world .obj[data-id]").forEach((o) => {
        if (!ids.has(o.dataset.id!)) return;
        const q = o.getBoundingClientRect();
        l = Math.min(l, q.left); tp = Math.min(tp, q.top); r = Math.max(r, q.right); b = Math.max(b, q.bottom);
      });
      if (r > l) next = { l: Math.round(l - sr.left), t: Math.round(tp - sr.top), w: Math.round(r - l), h: Math.round(b - tp) };
    }
    if (JSON.stringify(next) !== JSON.stringify(gbox)) setGbox(next);
  });

  /**
   * Turning snaps to 15° steps (15, 30, 45, 90…) when it comes within a few degrees of one; Shift locks to them,
   * Ctrl or Alt turns snapping off. A chip at the top of the canvas shows the angle while you turn.
   */
  const [rotChip, setRotChip] = useState<string | null>(null);
  const snapAngle = (v: number, ev: PointerEvent) => {
    if (ev.shiftKey) return Math.round(v / 15) * 15;
    if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && ui.snap) { const n = Math.round(v / 15) * 15; if (Math.abs(v - n) < 3.5) return n; }
    return Math.round(v * 10) / 10;
  };
  const degTxt = (v: number) => `${Math.round(v * 10) / 10}°`;
  const endChip = () => setRotChip(null);

  // the box around several selected items (not a group): drag to move them, turn them with the knob
  const [mbox, setMbox] = useState<{ l: number; t: number; w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const stage = wrap.current?.querySelector(".stage");
    let next: typeof mbox = null;
    if (ui.multi.length > 1 && stage) {
      const ids = new Set(ui.multi), sr = stage.getBoundingClientRect();
      let l = Infinity, tp = Infinity, r = -Infinity, b = -Infinity;
      stage.querySelectorAll<HTMLElement>(".world .obj[data-id]").forEach((o) => {
        if (!ids.has(o.dataset.id!)) return;
        const q = o.getBoundingClientRect();
        l = Math.min(l, q.left); tp = Math.min(tp, q.top); r = Math.max(r, q.right); b = Math.max(b, q.bottom);
      });
      if (r > l) next = { l: Math.round(l - sr.left), t: Math.round(tp - sr.top), w: Math.round(r - l), h: Math.round(b - tp) };
    }
    if (JSON.stringify(next) !== JSON.stringify(mbox)) setMbox(next);
  });
  /**
   * Turn several selected items together around their middle: each keeps its place relative to the others
   * (they swing round the middle) and turns by the same amount (3D-tilted ones turn as a whole).
   * Items inside a group move as their group: the keyframe goes on the group, not on its items.
   * It always keyframes: a keyframe at the playhead holds the new turn, and anything that had no keyframes
   * also gets one at its start holding where it was — so it turns over time instead of jumping.
   */
  function startMultiRotate(e: React.PointerEvent) {
    if (!mbox) return;
    e.stopPropagation(); e.preventDefault();
    const sr = wrap.current!.querySelector(".stage")!.getBoundingClientRect();
    const center = canvasScreen(mbox.l + mbox.w / 2, mbox.t + mbox.h / 2);
    const cx = center.x, cy = center.y;
    const a0 = Math.atan2(e.clientY - cy, e.clientX - cx);
    // what turns: each selected item on its own, or the outermost group it sits in
    const sel = project.items.filter((i) => ui.multi.includes(i.id));
    // the middle, on the canvas (worked out exactly, not from the box's screen pixels)
    const bx = sel.map((it) => { const s = itemState(project, it, t), hw = (it.w * s.scale) / 2, hh = (it.h * s.scale) / 2; return [s.x - hw, s.y - hh, s.x + hw, s.y + hh]; });
    const px = sel.length ? (Math.min(...bx.map((q) => q[0])) + Math.max(...bx.map((q) => q[2]))) / 2 : (cx - sr.left) / k;
    const py = sel.length ? (Math.min(...bx.map((q) => q[1])) + Math.max(...bx.map((q) => q[3]))) / 2 : (cy - sr.top) / k;
    const groupIds = [...new Set(sel.map((it) => groupChain(project, it).at(-1)?.id).filter((x): x is string => !!x))];
    const loose = sel.filter((it) => !groupChain(project, it).length);
    type Start = { id: string; wx: number; wy: number; x0: number; y0: number; r: { rx: number; ry: number; rz: number } };
    const itemStart: Start[] = loose.map((it) => { const s = itemState(project, it, t); return { id: it.id, wx: s.x, wy: s.y, x0: ownValue(it, "x", t), y0: ownValue(it, "y", t), r: { rx: ownValue(it, "rx", t), ry: ownValue(it, "ry", t), rz: ownValue(it, "rz", t) } }; });
    const groupStart: (Start & { from: number })[] = groupIds.map((gid) => {
      const g = project.tracks.find((x) => x.id === gid)!, G = groupValues(g, t), pv = groupPivot(project, g, t);
      const from = Math.min(...itemsInGroup(project, gid).map((i) => i.start));
      return { id: gid, wx: pv.x + G.x, wy: pv.y + G.y, x0: G.x, y0: G.y, r: { rx: G.rx, ry: G.ry, rz: G.rz }, from };
    });
    const tilted = (r: { rx: number; ry: number }) => Math.abs(r.rx % 360) > 0.01 || Math.abs(r.ry % 360) > 0.01;
    checkpoint();
    const mv = (ev: PointerEvent) => {
      const d = snapAngle(((Math.atan2(ev.clientY - cy, ev.clientX - cx) - a0) * 180) / Math.PI, ev);
      setRotChip(`Turned ${d > 0 ? "+" : ""}${degTxt(d)} · ${[...groupStart.map((q) => project.tracks.find((g) => g.id === q.id)?.name ?? "Group"), ...itemStart.map((q) => project.items.find((i) => i.id === q.id)?.name ?? "")].slice(0, 4).join(" · ")}${groupStart.length + itemStart.length > 4 ? " …" : ""}`);
      const c = Math.cos((d * Math.PI) / 180), n = Math.sin((d * Math.PI) / 180);
      const swing = (q: Start) => { const dx = q.wx - px, dy = q.wy - py; return [q.x0 + px + dx * c - dy * n - q.wx, q.y0 + py + dx * n + dy * c - q.wy]; };
      const turned = (r: Start["r"]) => (tilted(r) ? composeRotation({ rx: 0, ry: 0, rz: d }, r) : { rx: r.rx, ry: r.ry, rz: r.rz + d });
      edit((p) => {
        for (const q of itemStart) {
          const it = p.items.find((i) => i.id === q.id);
          if (!it) continue;
          const local = Math.min(Math.max(t - it.start, 0), it.end - it.start);
          const props: Prop[] = tilted(q.r) ? ["x", "y", "rx", "ry", "rz"] : ["x", "y", "rz"];
          // nothing animated yet: first a keyframe at its start holding where it was
          if (!keyTimes(it).length && local > 0.05) for (const pr of props) addKey(it, pr, 0);
          for (const pr of props) if (!it.keys[pr]?.some((k) => Math.abs(k.t - local) < 1e-3)) addKey(it, pr, local);
          const [nx, ny] = swing(q), R = turned(q.r);
          const set = (pr: Prop, v: number) => { const kk = it.keys[pr]?.find((k) => Math.abs(k.t - local) < 1e-3); if (kk) kk.v = Math.round(v * 100) / 100; };
          set("x", nx); set("y", ny); set("rz", R.rz); if (tilted(q.r)) { set("rx", R.rx); set("ry", R.ry); }
        }
        for (const q of groupStart) {
          const g = p.tracks.find((x) => x.id === q.id);
          if (!g) continue;
          const keys = (g.keys ??= {});
          const props: Prop[] = tilted(q.r) ? ["x", "y", "rx", "ry", "rz"] : ["x", "y", "rz"];
          const def = (pr: Prop) => g.base?.[pr] ?? (pr === "scale" || pr === "opacity" ? 1 : 0);
          const has = Object.values(keys).some((ks) => ks?.length);
          const addG = (pr: Prop, at: number) => {
            const ks = (keys[pr] ??= []);
            if (ks.some((kk) => Math.abs(kk.t - at) < 1e-3)) return;
            ks.push({ t: at, v: sampleKeys(ks, at, def(pr)), ease: "ease" }); ks.sort((a, b) => a.t - b.t);
          };
          if (!has && t - q.from > 0.05) for (const pr of props) addG(pr, q.from);
          for (const pr of props) addG(pr, t);
          const [nx, ny] = swing(q), R = turned(q.r);
          const set = (pr: Prop, v: number) => { const kk = keys[pr]?.find((x) => Math.abs(x.t - t) < 1e-3); if (kk) kk.v = Math.round(v * 100) / 100; };
          set("x", nx); set("y", ny); set("rz", R.rz); if (tilted(q.r)) { set("rx", R.rx); set("ry", R.ry); }
        }
      }, false);
    };
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); endChip(); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  }

  /** The items under a point on the canvas, front to back (locked ones left out). */
  function stackAt(x: number, y: number): string[] {
    const ids: string[] = [];
    // hidden masks are on the canvas but don't take clicks: let them be found for this one look
    const hid = [...masks].map((id) => document.querySelector<HTMLElement>(`.world .obj[data-id="${id}"]`)).filter((x): x is HTMLElement => !!x);
    hid.forEach((el) => { el.style.pointerEvents = "auto"; });
    const under = document.elementsFromPoint(x, y);
    hid.forEach((el) => { el.style.pointerEvents = "none"; });
    // a hidden text mask counts only on its letters (not the gaps between them)
    const onLetters = (it: Item) => {
      if (it.kind !== "text" || !masks.has(it.id) || vcam) return true;
      const wr = document.querySelector(".world")?.getBoundingClientRect();
      const L = wr && textLetters(project, it, t, appSans());
      if (!wr || !L) return true;
      const sc = wr.width / project.width, wx = (x - wr.left) / sc, wy = (y - wr.top) / sc;
      const c = (hitCtx ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true }))! as CanvasRenderingContext2D & { letterSpacing: string; wordSpacing: string };
      c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, 4, 4);
      c.font = L.font; c.letterSpacing = `${L.spacing}px`; c.wordSpacing = `${L.wordSpacing}px`; c.textBaseline = L.central ? "middle" : "alphabetic"; c.fillStyle = "#000";
      for (const pc of L.pieces) { c.setTransform(1, 0, 0, 1, 2 - wx, 2 - wy); c.transform(...pc.m); c.fillText(pc.text, pc.x, pc.y); }
      const d = c.getImageData(0, 0, 4, 4).data;
      for (let n = 3; n < d.length; n += 4) if (d[n] > 0) return true;
      return false;
    };
    for (const el of under) {
      const o = (el as HTMLElement).closest?.<HTMLElement>(".world .obj[data-id]");
      const id = (el as Element).closest?.("[data-pathtext]")?.getAttribute("data-pathtext")?.split("~")[0] ?? o?.dataset.id;
      if (!id || ids.includes(id)) continue;
      const it = project.items.find((i) => i.id === id);
      if (it && !itemLocked(project, it) && onLetters(it)) ids.push(id);
    }
    return ids;
  }

  /**
   * Picking the exact item under the pointer — even inside a group, and even through the box drawn around a
   * selected group or several items:
   * - Shift-click adds it to the selection (or takes it out).
   * - Ctrl-click selects it; Ctrl-click again in the same place selects the item behind it, and so on round
   *   the stack. Keep holding the button and drag to move the one you've picked.
   */
  function ctrlPick(e: React.PointerEvent): boolean {
    if (!(e.shiftKey || e.ctrlKey || e.metaKey) || e.button !== 0) return false;
    const stack = stackAt(e.clientX, e.clientY);
    e.stopPropagation(); e.preventDefault();
    if (!stack.length) return true;
    if (e.shiftKey) {
      // from a selected group, start a fresh selection with this item
      const id = stack[0];
      const cur = ui.selGroup ? [] : ui.multi.length ? ui.multi : selected ? [selected] : [];
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      if (next.length === 1) select(next[0]); else useStore.getState().selectMany(next);
      return true;
    }
    // Ctrl: step through what's stacked here, front to back
    const at = ui.selGroup || ui.multi.length > 1 ? -1 : stack.indexOf(selected ?? "");
    const next = stack[(at + 1) % stack.length];
    const it = project.items.find((i) => i.id === next)!;
    select(next);
    if (stack.length > 1) toast(`${it.name} · ${stack.indexOf(next) + 1} of ${stack.length}`);
    startMove(e, it);
    return true;
  }

  /** Text on a path: dragging it slides it along the path (its "Along" value, keyframed like any other). */
  function startSlide(e: React.PointerEvent, item: Item) {
    const sx = e.clientX, sy = e.clientY;
    const g = item.kind === "text" ? pathGlyphs(project, resolveItem(item, t - item.start), t, appSans()) : pathPlace(project, item, t);
    if (!g) return;
    const c0 = g.center, proj = project;
    let near = numAt(item, "pathOffset", t - item.start), moved = false;
    const mv = (ev: PointerEvent) => {
      const d = pointerDelta(ev.clientX - sx, ev.clientY - sy);
      const dx = d.x / (k * camZoom), dy = d.y / (k * camZoom);
      if (!moved && Math.hypot(dx, dy) * k * camZoom < 3) return;
      if (!moved) { moved = true; checkpoint(); }
      const v = pathOffsetAt(proj, item, t, [c0.x + dx, c0.y + dy], near);
      if (v == null) return;
      near = v;
      edit((p) => { const it = p.items.find((i) => i.id === item.id); if (it) setNum(it, "pathOffset", t, v); }, false);
    };
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  }

  function startMove(e: React.PointerEvent, item: Item) {
    const multi = useStore.getState().ui.multi;
    if (item.onPath && item.kind !== "motion" && !(multi.length > 1 && multi.includes(item.id))) { startSlide(e, item); return; }
    const sx = e.clientX, sy = e.clientY;
    const x0 = ownValue(item, "x", t), y0 = ownValue(item, "y", t);
    const st = itemState(project, item, t);
    const gx = st.x - x0, gy = st.y - y0; // group offset at this moment
    // everything selected moves together — and whatever they mask comes along, keeping its place relative to
    // the mask (unless that item is set to move on its own), at any depth (a mask of a mask…)
    const sel0 = multi.length && multi.includes(item.id) ? multi : [item.id];
    const ids = [...sel0, ...maskFollowers(project, sel0).filter((id) => { const o = project.items.find((i) => i.id === id); return o && !itemLocked(project, o); })];
    // where every other visible item sits right now (its on-screen box, 3D offset and scale included)
    const others = project.items.filter((o) => !ids.includes(o.id) && o.kind !== "audio").flatMap((o) => {
      const os = itemState(project, o, t);
      if (!os.visible) return [];
      const angle = (os.rz * Math.PI) / 180, c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
      const hw = (o.w * Math.abs(os.scale) * c + o.h * Math.abs(os.scale) * s) / 2;
      const hh = (o.w * Math.abs(os.scale) * s + o.h * Math.abs(os.scale) * c) / 2;
      return [{ xs: [os.x - hw, os.x, os.x + hw], ys: [os.y - hh, os.y, os.y + hh] }];
    });
    const movers = ids.map((id) => { const it = project.items.find((i) => i.id === id)!; return { id, x0: ownValue(it, "x", t), y0: ownValue(it, "y", t) }; });
    let moved = false;
    const mv = (ev: PointerEvent) => {
      const d = pointerDelta(ev.clientX - sx, ev.clientY - sy);
      const dx = d.x / (k * camZoom), dy = d.y / (k * camZoom);
      if (!moved && Math.hypot(dx, dy) * k * camZoom < 3) return;
      if (!moved) { moved = true; checkpoint(); }
      let x = x0 + dx, y = y0 + dy;
      const g: { v?: number; h?: number } = {};
      if (ui.snap && !ev.altKey && !ev.ctrlKey && !ev.metaKey) {
        if (ui.grid && ui.gridOpts.snap) {
          const S = ui.gridOpts.size / 2, ox = project.width / 2, oy = project.height / 2;
          x = Math.round((x + gx - ox) / S) * S + ox - gx; y = Math.round((y + gy - oy) / S) * S + oy - gy;
        }
        // snap edges and centre to the canvas centre and to every other item on screen
        const tol = 10 / (k * camZoom), angle = (st.rz * Math.PI) / 180, c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
        const hw = (item.w * Math.abs(st.scale) * c + item.h * Math.abs(st.scale) * s) / 2;
        const hh = (item.w * Math.abs(st.scale) * s + item.h * Math.abs(st.scale) * c) / 2;
        let bx = tol, by = tol;
        const tryX = (T: number) => { for (const o of [-hw, 0, hw]) { const dd = Math.abs(x + gx + o - T); if (dd < bx) { bx = dd; x = T - o - gx; g.v = T; } } };
        const tryY = (T: number) => { for (const o of [-hh, 0, hh]) { const dd = Math.abs(y + gy + o - T); if (dd < by) { by = dd; y = T - o - gy; g.h = T; } } };
        tryX(project.width / 2); tryY(project.height / 2);
        if (ui.gridOpts.thirds) { tryX(project.width / 3); tryX((project.width * 2) / 3); tryY(project.height / 3); tryY((project.height * 2) / 3); }
        for (const o of others) { for (const T of o.xs) tryX(T); for (const T of o.ys) tryY(T); }
      }
      setGuides(g);
      const ddx = x - x0, ddy = y - y0;
      edit((p) => {
        for (const m of movers) {
          const it = p.items.find((i) => i.id === m.id);
          if (!it) continue;
          setValue(it, "x", t, Math.round(m.x0 + ddx));
          setValue(it, "y", t, Math.round(m.y0 + ddy));
        }
      }, false);
    };
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); setGuides({}); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  }

  /** Adjusting an image: drag moves it inside the shape. */
  function startPan(e: React.PointerEvent, item: Item) {
    e.preventDefault();
    const st0 = itemState(project, item, t);
    const sx = e.clientX, sy = e.clientY, x0 = item.imgX ?? 0, y0 = item.imgY ?? 0;
    const pw = item.w * st0.scale * k / 100, ph = item.h * st0.scale * k / 100;
    checkpoint();
    const mv = (ev: PointerEvent) => edit((p) => {
      const it = p.items.find((i) => i.id === item.id)!;
      const d = pointerDelta(ev.clientX - sx, ev.clientY - sy);
      it.imgX = Math.round((x0 + d.x / pw) * 10) / 10;
      it.imgY = Math.round((y0 + d.y / ph) * 10) / 10;
    }, false);
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  }
  const cropItem = project.items.find((i) => i.id === ui.cropping);
  const zoomImg = (z: number) => cropItem && edit((p) => { const it = p.items.find((i) => i.id === cropItem.id)!; it.imgZoom = Math.min(Math.max(z, 0.2), 6); }, false);

  // Enter / Escape finish adjusting an image
  useEffect(() => {
    if (!ui.cropping) return;
    const k2 = (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === "Escape") { e.stopPropagation(); setUI({ cropping: null }); } };
    addEventListener("keydown", k2, true);
    return () => removeEventListener("keydown", k2, true);
  }, [ui.cropping]);

  /** Drag on empty canvas to box-select items (Shift adds to the selection). */
  function startMarquee(e: React.PointerEvent) {
    const stageR = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const sx = e.clientX, sy = e.clientY, add = e.shiftKey;
    const base = add ? (ui.multi.length ? ui.multi : selected ? [selected] : []) : [];
    let box: { l: number; t: number; r: number; b: number } | null = null;
    const mv = (ev: PointerEvent) => {
      box = { l: Math.min(sx, ev.clientX), t: Math.min(sy, ev.clientY), r: Math.max(sx, ev.clientX), b: Math.max(sy, ev.clientY) };
      if (box.r - box.l < 3 && box.b - box.t < 3) return;
      setMarquee({ left: box.l - stageR.left, top: box.t - stageR.top, width: box.r - box.l, height: box.b - box.t });
      setMhits(hits().map((o) => { const r = o.getBoundingClientRect(); return { id: o.dataset.id!, left: r.left - stageR.left, top: r.top - stageR.top, width: r.width, height: r.height }; }));
    };
    const hits = () => [...document.querySelectorAll<HTMLElement>(".world .obj[data-id]")].filter((o) => { const it = project.items.find((i) => i.id === o.dataset.id); return !masks.has(o.dataset.id!) && (!it || !itemLocked(project, it)); }).filter((o) => {
      const r = o.getBoundingClientRect();
      return r.right > box!.l && r.left < box!.r && r.bottom > box!.t && r.top < box!.b;
    });
    const up = () => {
      removeEventListener("pointermove", mv); removeEventListener("pointerup", up);
      setMarquee(null); setMhits([]);
      if (!box || (box.r - box.l < 3 && box.b - box.t < 3)) { if (!add) select(null); return; }
      const hit = hits().map((o) => o.dataset.id!);
      useStore.getState().selectMany([...new Set([...base, ...hit])]);
    };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  }

  /* ---------------- a selected group: one box around all its items ---------------- */
  const P = (gid: string, p: "x" | "y" | "scale" | "rz") => prop(null, gid, p);
  function groupDrag(e: React.PointerEvent, onMove: (ev: PointerEvent, dx: number, dy: number) => void, onEnd?: () => void) {
    e.stopPropagation(); e.preventDefault();
    const sx = e.clientX, sy = e.clientY;
    let started = false;
    const mv = (ev: PointerEvent) => {
      if (!started) { if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return; started = true; checkpoint(); }
      const d = pointerDelta(ev.clientX - sx, ev.clientY - sy);
      onMove(ev, d.x, d.y);
    };
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); onEnd?.(); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  }
  function startGroupMove(e: React.PointerEvent, gid: string) {
    const x0 = P(gid, "x").get(), y0 = P(gid, "y").get();
    const members = itemsInGroup(project, gid).filter((it) => it.kind !== "audio" && !itemHidden(project, it));
    const memberIds = new Set(members.map((it) => it.id));
    const boxes = members.flatMap((it) => {
      const state = itemState(project, it, t);
      if (!state.visible) return [];
      const hw = (it.w * state.scale) / 2, hh = (it.h * state.scale) / 2;
      return [{ left: state.x - hw, right: state.x + hw, top: state.y - hh, bottom: state.y + hh }];
    });
    const bounds = boxes.length ? {
      left: Math.min(...boxes.map((b) => b.left)), right: Math.max(...boxes.map((b) => b.right)),
      top: Math.min(...boxes.map((b) => b.top)), bottom: Math.max(...boxes.map((b) => b.bottom)),
    } : { left: project.width / 2, right: project.width / 2, top: project.height / 2, bottom: project.height / 2 };
    const cx = (bounds.left + bounds.right) / 2, cy = (bounds.top + bounds.bottom) / 2;
    const others = project.items.filter((it) => !memberIds.has(it.id) && it.kind !== "audio" && !itemHidden(project, it)).flatMap((it) => {
      const state = itemState(project, it, t);
      if (!state.visible) return [];
      const hw = (it.w * state.scale) / 2, hh = (it.h * state.scale) / 2;
      return [{ xs: [state.x - hw, state.x, state.x + hw], ys: [state.y - hh, state.y, state.y + hh] }];
    });
    const group = project.tracks.find((tr) => tr.id === gid);
    const parentTransforms: ReturnType<typeof groupValues>[] = [];
    for (let parentId = group?.parent; parentId;) {
      const parent = project.tracks.find((tr) => tr.id === parentId && tr.kind === "group");
      if (!parent) break;
      parentTransforms.push(groupValues(parent, t));
      parentId = parent.parent;
    }
    const toWorld = (x: number, y: number) => {
      let vx = x, vy = y, vz = 0;
      for (const transform of parentTransforms) {
        vx *= transform.scale; vy *= transform.scale; vz *= transform.scale;
        const rad = Math.PI / 180;
        let c = Math.cos(transform.rz * rad), s = Math.sin(transform.rz * rad);
        [vx, vy] = [vx * c - vy * s, vx * s + vy * c];
        c = Math.cos(transform.ry * rad); s = Math.sin(transform.ry * rad);
        [vx, vz] = [vx * c + vz * s, -vx * s + vz * c];
        c = Math.cos(transform.rx * rad); s = Math.sin(transform.rx * rad);
        [vy, vz] = [vy * c - vz * s, vy * s + vz * c];
      }
      return { x: vx, y: vy };
    };
    const xx = toWorld(1, 0), yy = toWorld(0, 1);
    const det = xx.x * yy.y - yy.x * xx.y;
    const toLocal = (x: number, y: number) => Math.abs(det) < 1e-8
      ? { x, y }
      : { x: (x * yy.y - y * yy.x) / det, y: (xx.x * y - xx.y * x) / det };
    groupDrag(e, (ev, dx, dy) => {
      let nx = dx / (k * camZoom), ny = dy / (k * camZoom);
      if (ev.shiftKey) { if (Math.abs(nx) > Math.abs(ny)) ny = 0; else nx = 0; }
      const desired = toWorld(nx, ny);
      let wx = desired.x, wy = desired.y;
      const guides: { v?: number; h?: number } = {};
      if (ui.snap && !ev.altKey && !ev.ctrlKey && !ev.metaKey) {
        if (ui.grid && ui.gridOpts.snap) {
          const S = ui.gridOpts.size / 2;
          wx = Math.round((cx + wx - project.width / 2) / S) * S + project.width / 2 - cx;
          wy = Math.round((cy + wy - project.height / 2) / S) * S + project.height / 2 - cy;
        }
        const tol = 10 / (k * camZoom), halfW = (bounds.right - bounds.left) / 2, halfH = (bounds.bottom - bounds.top) / 2;
        let bx = tol, by = tol;
        const tryX = (target: number) => {
          for (const offset of [-halfW, 0, halfW]) {
            const at = cx + wx + offset, distance = Math.abs(at - target);
            if (distance < bx) { bx = distance; wx += target - at; guides.v = target; }
          }
        };
        const tryY = (target: number) => {
          for (const offset of [-halfH, 0, halfH]) {
            const at = cy + wy + offset, distance = Math.abs(at - target);
            if (distance < by) { by = distance; wy += target - at; guides.h = target; }
          }
        };
        tryX(project.width / 2); tryY(project.height / 2);
        if (ui.gridOpts.thirds) { tryX(project.width / 3); tryX((project.width * 2) / 3); tryY(project.height / 3); tryY((project.height * 2) / 3); }
        for (const other of others) { for (const target of other.xs) tryX(target); for (const target of other.ys) tryY(target); }
      }
      setGuides(guides);
      const local = toLocal(wx, wy);
      P(gid, "x").set(Math.round(x0 + local.x)); P(gid, "y").set(Math.round(y0 + local.y));
    }, () => setGuides({}));
  }
  function startGroupScale(e: React.PointerEvent, gid: string, cx: number, cy: number) {
    const s0 = P(gid, "scale").get(), d0 = Math.max(4, Math.hypot(e.clientX - cx, e.clientY - cy));
    groupDrag(e, (ev) => { P(gid, "scale").set(Math.max(0.02, Math.round(((s0 * Math.hypot(ev.clientX - cx, ev.clientY - cy)) / d0) * 1000) / 1000)); });
  }
  function startGroupRotate(e: React.PointerEvent, gid: string, cx: number, cy: number) {
    const r0 = P(gid, "rz").get(), a0 = Math.atan2(e.clientY - cy, e.clientX - cx);
    groupDrag(e, (ev) => {
      const v = snapAngle(r0 + ((Math.atan2(ev.clientY - cy, ev.clientX - cx) - a0) * 180) / Math.PI, ev);
      setRotChip(`${project.tracks.find((g) => g.id === gid)?.name ?? "Group"} ${degTxt(v)}`);
      P(gid, "rz").set(v);
    }, endChip);
  }

  function startRotate(e: React.PointerEvent) {
    if (!sel || !selState) return;
    e.stopPropagation(); e.preventDefault();
    const center = canvasScreen(selState.x, selState.y);
    const ox = center.x, oy = center.y;
    const a0 = Math.atan2(e.clientY - oy, e.clientX - ox);
    const own0 = ownValue(sel, "rz", t);
    checkpoint();
    const mv = (ev: PointerEvent) => {
      const v = snapAngle(own0 + ((Math.atan2(ev.clientY - oy, ev.clientX - ox) - a0) * 180) / Math.PI, ev);
      setRotChip(`${sel.name} ${degTxt(v)}`);
      edit((p) => { setValue(p.items.find((i) => i.id === sel.id)!, "rz", t, v); }, false);
    };
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); endChip(); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  }

  /**
   * Corner handles scale the item and keep its shape (Shift: free).
   * Resizing stays centered so the item's position does not move.
   */
  function startResize(e: React.PointerEvent, handle: string) {
    if (!sel || !selState) return;
    e.stopPropagation();
    const sx = e.clientX, sy = e.clientY, w0 = sel.w, h0 = sel.h, sc = selState.scale || 1, fs0 = sel.fontSize ?? 100;
    const fx = handle.includes("e") ? 1 : handle.includes("w") ? -1 : 0;
    const fy = handle.includes("s") ? 1 : handle.includes("n") ? -1 : 0;
    const corner = fx !== 0 && fy !== 0;
    // an animated item is resized through its Scale, so the change belongs to this moment's keyframe only
    const animated = Object.values(sel.keys).some((ks) => ks && ks.length);
    const sc0 = ownValue(sel, "scale", t);
    const ang = (selState.rz * Math.PI) / 180, ca = Math.cos(ang), sa = Math.sin(ang);
    checkpoint();
    const mv = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / k, dy = (ev.clientY - sy) / k;
      // pointer movement along the item's own (rotated) sides
      const lx = (dx * ca + dy * sa) / sc, ly = (-dx * sa + dy * ca) / sc;
      const m = 2;
      let w = fx ? Math.max(20, w0 + m * fx * lx) : w0;
      let h = fy ? Math.max(20, h0 + m * fy * ly) : h0;
      let r = 1;
      // locked proportions: side handles scale both ways too
      if (sel.lockRatio && !corner) { const r2 = fx ? w / w0 : h / h0; w = w0 * r2; h = h0 * r2; }
      if (corner && !ev.shiftKey) { r = Math.max(0.02, (fx * lx / w0 + fy * ly / h0) * (m / 2) + 1); w = Math.max(20, w0 * r); h = Math.max(20, h0 * r); r = w / w0; }
      else if (corner) r = Math.max(w / w0, h / h0);
      if (ui.grid && ui.gridOpts.snap && ui.snap && !ev.altKey && !ev.ctrlKey && !ev.metaKey) { const S = ui.gridOpts.size / 2; w = Math.round(w / S) * S || w; h = Math.round(h / S) * S || h; }
      edit((p) => {
        const it = p.items.find((i) => i.id === sel.id)!;
        if (animated && corner) { setValue(it, "scale", t, Math.max(0.02, Math.round(sc0 * r * 1000) / 1000)); return; }
        it.w = Math.round(w); it.h = Math.round(h);
        if (it.kind === "text") {
          if (corner && !it.wrap) it.fontSize = Math.max(6, Math.round(fs0 * r));
          else if (fx && !fy) it.wrap = true; // pulling a side of text sets its width, and the text wraps inside it
        } else if (it.text && corner) it.fontSize = Math.max(6, Math.round(fs0 * r));
      }, false);
    };
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  }

  return (
    <motion.section {...anim.viewport} ref={viewerRef} className="card viewer" aria-label="Canvas" style={{ position: "relative" }}>
      {/* item effects: one SVG filter per item, rebuilt for the current moment (they can animate) */}
      <svg className="fxdefs" width="0" height="0" aria-hidden="true" dangerouslySetInnerHTML={{ __html: `<defs>${itemFxFilter("fxi-canvas", [...resolveFx(project.canvasFx, frameT) ?? [], ...activeTrackFx], frameT) ?? ""}${items.map((it) => {
        const local = (ui.trimPreview != null ? frameT : preview?.itemId === it.id ? preview.t : frameT) - it.start;
        const fx = resolveItemFx(itemWithGroupFx(project, it, local + it.start), local)?.filter((effect) => effect.kind !== "glass");
        return itemFxFilter(`fxi-${it.id}`, fx, local);
      }).join("")}</defs>` }} />
      {project.items.filter((i) => i.kind === "audio" && i.src).map((i) => <AudioPlayer key={i.id} item={i} />)}
      <div className={"stagewrap" + (board ? ` board ${ui.boardMode === "content" ? "content-mode" : "canvas-mode"}` : "") + (ui.hand ? " hand" : "")} ref={wrap}
        onWheel={board && cam ? (e) => {
          const r = wrap.current!.getBoundingClientRect();
          const mx = e.clientX - r.left - r.width / 2, my = e.clientY - r.top - r.height / 2;
          const anchor = viewportPointAt(cam, { x: mx + wsize.w / 2, y: my + wsize.h / 2 }, wsize);
          const nz = Math.min(4, Math.max(0.02, cam.z * Math.exp(-e.deltaY * 0.0015)));
          const offset = viewportDeltaAt({ ...cam, z: nz }, mx, my);
          setCam({ ...cam, x: anchor.x - offset.x, y: anchor.y - offset.y, z: nz });
        } : undefined}>
        {board && cam && <BoardPlane project={rawProject} cam={cam} setCam={setCam} size={wsize} live={live} />}
        {/* the hand: a layer over the whole view that only moves and zooms it (nothing under it gets picked) */}
        {ui.hand && <div className="handpad" onPointerDown={handDrag} onContextMenu={(e) => e.preventDefault()} onDoubleClick={() => (board ? setCam(fitCam(rawProject, wsize.w, wsize.h)) : setVz({ z: 1, x: 0, y: 0 }))} />}
        {ui.hand && (
          <div className="handctl" onPointerDown={(e) => e.stopPropagation()}>
            {!board && <CanvasPeek project={project} t={frameT} k={k} vz={vz} size={wsize} kFit={kFit} setVz={setVz} />}
            <div className="hzoom">
              <button title="Zoom out" aria-label="Zoom out" onClick={() => (board && cam ? setCam({ ...cam, z: Math.max(0.02, cam.z / 1.25) }) : zoomStep(1 / 1.25))}><Icon name="zout" size={14} /></button>
              <button className="hpct" title="Back to fit" onClick={() => (board ? setCam(fitCam(rawProject, wsize.w, wsize.h)) : setVz({ z: 1, x: 0, y: 0 }))}>{Math.round(k * 100)}%</button>
              <button title="Zoom in" aria-label="Zoom in" onClick={() => (board && cam ? setCam({ ...cam, z: Math.min(4, cam.z * 1.25) }) : zoomStep(1.25))}><Icon name="zin" size={14} /></button>
            </div>
          </div>
        )}
        {board && cam && (() => {
          const l = lscreen.x, tp = lscreen.y, cw = project.width * k, ch = project.height * k;
          const hole = [[0, 0], [project.width, 0], [project.width, project.height], [0, project.height]].map(([x, y]) => {
            const p = canvasToBoard(rawProject, live, { x, y });
            const point = boardPointAt(cam, p, wsize);
            return `${point.x} ${point.y}`;
          });
          const clip = `path(evenodd, "M0 0H${wsize.w}V${wsize.h}H0Z M${hole[0]}L${hole[1]}L${hole[2]}L${hole[3]}Z")`;
          return <>
            <div className="bveil" style={{ clipPath: clip }} />
            <div className="blive" style={{ left: l, top: tp, width: cw, height: ch, transform: `rotate(${cam.rotation + boardRotation(rawProject, live)}deg)` }} />
          </>;
        })()}
        <div
          className="stage" ref={stageRef}
          style={{
            width: project.width * k, height: project.height * k,
            background: boardTransitionReady ? "#000" : undefined,
            ...(zoomed ? { translate: `${vz.x}px ${vz.y}px` } : {}),
            ...(board && cam ? { position: "absolute", left: lscreen.x, top: lscreen.y, overflow: "visible", zIndex: 1, transform: `rotate(${cam.rotation + boardRotation(rawProject, live)}deg)`, transformOrigin: "center", pointerEvents: ui.boardMode === "content" ? "auto" : "none" } : {}),
          }}
          onDragOver={(e) => { if (e.dataTransfer.types.includes("moshion/asset")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } }}
          onDrop={(e) => {
            const id = e.dataTransfer.getData("moshion/asset");
            const a = project.assets?.find((x) => x.id === id);
            if (!a) return;
            e.preventDefault();
            if (board && cam) {
              const r = wrap.current!.getBoundingClientRect();
              const point = viewportPointAt(cam, { x: e.clientX - r.left, y: e.clientY - r.top }, wsize);
              const local = boardToCanvas(rawProject, live, point);
              placeAsset(a, undefined, { x: Math.round(local.x), y: Math.round(local.y) });
            } else {
              const r = e.currentTarget.getBoundingClientRect();
              placeAsset(a, undefined, { x: Math.round((e.clientX - r.left) / k), y: Math.round((e.clientY - r.top) / k) });
            }
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            if ((e.target as HTMLElement).closest("[contenteditable]")) return;
            let el = (e.target as HTMLElement).closest<HTMLElement>(".obj");
            // a letter of text running along a path: that text (not the line or shape it sits on)
            let onPathId = (e.target as Element).closest?.("[data-pathtext]")?.getAttribute("data-pathtext")?.split("~")[0];
            // the line or shape it rides on is in front (a higher layer): the letters still win over it
            if (!onPathId && el) {
              const front = el.dataset.id;
              for (const u of document.elementsFromPoint(e.clientX, e.clientY)) {
                const pid = u.closest?.("[data-pathtext]")?.getAttribute("data-pathtext")?.split("~")[0];
                if (pid && project.items.find((i) => i.id === pid)?.onPath === front) { onPathId = pid; break; }
              }
            }
            if (onPathId) el = document.querySelector<HTMLElement>(`.world .obj[data-id="${CSS.escape(onPathId)}"]`) ?? el;
            { const hitItem = el && project.items.find((i) => i.id === el!.dataset.id); if (hitItem && itemLocked(project, hitItem)) el = null; }
            if (!el) { if (ui.cropping) setUI({ cropping: null }); if (ui.inGroup || ui.selGroup) setUI({ inGroup: null, selGroup: null }); startMarquee(e); return; }
            const item = project.items.find((i) => i.id === el.dataset.id)!;
            if (ui.cropping) {
              if (ui.cropping === item.id) { startPan(e, item); return; }
              setUI({ cropping: null });
            }
            // Ctrl- or Shift-click: add this exact item (never its group) to the selection, or take it out
            if (ctrlPick(e)) return;
            // Alt-click: step through the items stacked under the pointer, front to back
            if (e.altKey) {
              const stack = stackAt(e.clientX, e.clientY);
              if (stack.length) {
                const next = stack[(stack.indexOf(selected ?? "") + 1) % stack.length];
                const it = project.items.find((i) => i.id === next)!;
                const g = groupOf(project, it);
                setUI({ selGroup: null, inGroup: g ? g.id : null });
                select(next);
                if (stack.length > 1) toast(`${it.name} · ${stack.indexOf(next) + 1} of ${stack.length}`);
                startMove(e, it);
                return;
              }
            }
            // groups inside groups: a click picks the outermost group you're not already inside
            const chain = groupChain(project, item).reverse(); // outermost first
            const inside = ui.inGroup ? chain.findIndex((x) => x.id === ui.inGroup) : -1;
            const g = chain[inside + 1];
            if (g && !(ui.multi.length && ui.multi.includes(item.id))) {
              select(null); setUI({ selGroup: g.id, inGroup: inside >= 0 ? chain[inside].id : null, panel: null });
              startGroupMove(e, g.id);
              return;
            }
            if (!(ui.multi.length && ui.multi.includes(item.id))) select(item.id);
            startMove(e, item);
          }}
          onDoubleClick={(e) => {
            const el = (e.target as HTMLElement).closest<HTMLElement>(".obj");
            const it = el && project.items.find((i) => i.id === el.dataset.id);
            // double-click a grouped item: step inside the group and edit just that item
            // double-click: step one group deeper (and into the item itself at the innermost group)
            const chain = it ? groupChain(project, it).reverse() : [];
            if (it && chain.length && ui.selGroup) {
              const at = chain.findIndex((x) => x.id === ui.selGroup);
              const next = chain[at + 1];
              if (next) { select(null); setUI({ inGroup: chain[at].id, selGroup: next.id }); toast(`Inside ${chain[at].name}`); return; }
              select(it.id); toast(`Editing inside ${chain[chain.length - 1].name}`); return;
            }
            const g = it && groupOf(project, it);
            if (it && g && ui.inGroup !== g.id) { select(it.id); toast(`Editing inside ${g.name} · click outside to leave`); return; }
            if (it && it.kind !== "text" && (it.kind === "video" || it.fill.startsWith("url("))) { checkpoint(); select(it.id); setUI({ cropping: it.id, mode3d: false }); }
          }}
          onWheel={(e) => { if (cropItem) zoomImg((cropItem.imgZoom ?? 1) * Math.exp(-e.deltaY * 0.0015)); }}
          onContextMenu={(e) => {
            e.preventDefault(); // the gimbal opens from the timeline; the canvas gets the layer menu
            // the selected item wins when it's under the pointer (even with something on top of it)
            const stack = stackAt(e.clientX, e.clientY);
            if (!stack.length) { setUI({ ctx: null }); return; }
            const cur = ui.multi.length ? ui.multi : selected ? [selected] : [];
            const id = stack.find((x) => cur.includes(x)) ?? stack[0];
            if (!ui.multi.includes(id)) select(id);
            setUI({ wheel: null, ctx: { x: e.clientX, y: e.clientY, itemId: id } });
          }}
        >
          {boardTransitionReady && ts?.kind === "board" && <>
            <img className="tsnap-underlay" src={boardBgA} alt="" draggable={false}
              style={{ width: project.width * k, height: project.height * k, opacity: 1 - boardBackgroundBlend }} />
            <img className="tsnap-underlay incoming" src={boardBgB} alt="" draggable={false}
              style={{ width: project.width * k, height: project.height * k, opacity: boardBackgroundBlend }} />
          </>}
          <div
            className="world"
            style={{
              width: project.width, height: project.height, background: boardTransitionReady ? "transparent" : project.background,
              transform: `scale(${k})`, ["--k" as string]: k,
              ...(tl ? { ...layerCss(liveIsA ? tl.a : tl.b, k), zIndex: boardTransitionReady ? (liveIsA ? 1 : 2) : 1 } : {}),
            }}
          >
           {!boardTransitionReady && <BackgroundLayer project={project} t={frameT} />}
           <div style={{ position: "absolute", inset: 0, transformStyle: "flat", transform: innerTransform, filter: [project.canvasFx?.some((f) => !f.off && f.amount > 0) || activeTrackFx.length ? "url(#fxi-canvas)" : "", looksTransform(project, frameT).filter ?? ""].join(" ").trim() || undefined, transition: orbit ? "transform .5s cubic-bezier(.2,.8,.2,1)" : undefined }}>
            {stackAtTime(project, frameT, items).map(({ it, alpha, ghost }) => {
              const tt = ui.trimPreview != null ? frameT : preview?.itemId === it.id ? preview.t : blobPreview?.itemId === it.id ? blobPreview.t : frameT;
              const viewItem = itemWithGroupFx(project, it, tt);
              const s0 = itemState(project, it, tt);
              if (!s0.visible) return null;
              // a hidden mask: invisible, but there to be picked (Ctrl-click) — faint with onion skin on
              if (masks.has(it.id)) return ghost ? null : <ItemView key={it.id} item={it} s={s0} local={tt - it.start} editing={false} cropping={false} extra={{ opacity: ui.onion ? 0.22 : 0, pointerEvents: "none" }} />;
              const s = alpha < 1 ? { ...s0, opacity: s0.opacity * alpha } : s0;
              const path = it.kind === "text" && (it.onPath || it.follow) ? pathGlyphs(project, resolveItem(it, tt - it.start), tt, appSans()) : null;
              // anything else riding a line or outline: put where it sits on it, hinged round the edge
              const placed = it.kind !== "text" && it.onPath ? pathPlace(project, it, tt) : null;
              const bakedMask = bakedMaskOf(project, it);
              const clip = bakedMask ? undefined : maskClipPath(project, it, s, tt);
              // the fading copy at the item's old place in the stack (while it changes layer)
              // (text on a path: the copy is its letters on the path, never the plain text at its own spot)
              if (ghost) return path
                ? <TextOnPath key={it.id + "~layer"} item={resolveItem(it, tt - it.start)} s={s} g={path} clip={pathTextClip(project, it, tt)} fonts={letterFonts(it, tt - it.start)} local={tt - it.start} bounds={project} />
                : <ItemView key={it.id + "~layer"} item={{ ...viewItem, id: `${it.id}~layer` }} s={s} local={tt - it.start} editing={false} cropping={false} extra={{ clipPath: clip, pointerEvents: "none" }} />;
              // on the board a locked item stays inside its canvas card (nothing of it spills over the edge)
              const Wrap = board && itemLocked(project, it) ? BoardClip : Fragment;
              return (
                <Wrap key={it.id}>
                  {/* repeater copies, behind the item */}
                  {!path && repeatCopies(project, it, tt).map((c) => <ItemView key={`${it.id}~r${c.i}`} item={{ ...itemWithGroupFx(project, it, c.t), id: `${it.id}~r${c.i}` }} s={c.s} local={c.t - it.start} editing={false} cropping={false} extra={{ pointerEvents: "none", clipPath: clip }} />)}
                  {!!it.motionBlur && !path && blurTrail(project, it, tt).map((b) => (
                    <ItemView key={`${it.id}~mb${b.i}`} item={{ ...itemWithGroupFx(project, it, b.t), id: `${it.id}~mb${b.i}` }} s={{ ...b.s, opacity: b.s.opacity * alpha * b.a }} local={b.t - it.start} editing={false} cropping={false} extra={{ clipPath: maskClipPath(project, it, b.s, b.t), pointerEvents: "none" }} />
                  ))}
                  {ui.onion && maskOf(project, it) && <ItemView key={`${it.id}~whole`} item={{ ...it, id: `${it.id}~whole` }} s={s} local={tt - it.start} editing={false} cropping={false} extra={{ opacity: 0.22, pointerEvents: "none" }} />}
                  {["shape", "rect", "ellipse", "star", "text"].includes(it.kind) && resolveItemFx(viewItem, tt - it.start)?.some((f) => f.kind === "glass" && !f.off && f.amount > 0) && <LiveGlassOverlay project={project} sourceProject={rawProject} t={tt} k={k} item={viewItem} />}
                  <TextMaskDefs project={project} item={it} s={s} t={tt} />
                  {bakedMask && <BakedMaskDefs project={project} item={it} s={placed ? { ...s, x: placed.O[0], y: placed.O[1] } : onPathBox(project, it, s, path)} t={tt} />}
                  <ItemView item={viewItem} s={placed ? { ...s, x: placed.O[0], y: placed.O[1] } : onPathBox(project, it, s, path)} local={tt - it.start} editing={ui.editingText === it.id} cropping={ui.cropping === it.id} selected={it.id === selected && ui.multi.length < 2} extra={{ clipPath: clip, ...(bakedMask ? { maskImage: `url(#baked-mask-${it.id})`, WebkitMaskImage: `url(#baked-mask-${it.id})` } : textMaskOf(project, it, tt) ? { maskImage: `url(#tmask-${it.id})`, WebkitMaskImage: `url(#tmask-${it.id})` } : {}), ...(path ? { opacity: 0 } : {}), ...(placed ? { transform: placeCss(placed) } : {}) }} />
                  {path && <>
                    <TextOnPath item={resolveItem(it, tt - it.start)} s={s} g={path} clip={pathTextClip(project, it, tt)} fonts={letterFonts(it, tt - it.start)} local={tt - it.start} bounds={project} selected={ui.textSelection?.itemId === it.id ? ui.textSelection : null} />
                    {!!s.whiteFlash && <TextOnPath item={resolveItem(it, tt - it.start)} s={s} g={path} clip={pathTextClip(project, it, tt)} fonts={letterFonts(it, tt - it.start)} local={tt - it.start} bounds={project} flashOverlay />}
                    {!!s.whiteFlashGlow && <TextOnPath item={resolveItem(it, tt - it.start)} s={s} g={path} clip={pathTextClip(project, it, tt)} fonts={letterFonts(it, tt - it.start)} local={tt - it.start} bounds={project} glowOverlay />}
                  </>}
                </Wrap>
              );
            })}
            {/* onion skin: the selected item at its previous and next keyframes */}
            {ui.onion && sel && (() => {
              const ks = keyTimes(sel).map((k) => sel.start + k);
              const prev = [...ks].reverse().find((k) => k < frameT - 1e-3), next = ks.find((k) => k > frameT + 1e-3);
              return [prev, next].map((kt, i) => kt == null ? null : (
                <ItemView key={"onion" + i} item={{ ...sel, id: `${sel.id}~onion${i}` }} s={itemState(project, sel, kt)} local={kt - sel.start} editing={false} cropping={false}
                  extra={{ opacity: 0.22, pointerEvents: "none", outline: `2px dashed ${i ? "#2f6bff" : "#ff2e88"}`, outlineOffset: 4 }} />
              ));
            })()}
            {/* onion skin: where masked items really are (their whole outline) and the hidden masks cutting them */}
            {ui.onion && (() => {
              const lines: { id: string; d: string; kind: "masked" | "mask" }[] = [];
              const onNow = (it: Item) => frameT >= it.start && frameT < it.end && itemState(project, it, frameT).visible;
              const add = (it: Item, kind: "masked" | "mask") => {
                if (lines.some((l) => l.id === it.id) || !onNow(it)) return;
                const pts = itemOutline(project, it, frameT);
                if (pts?.length) lines.push({ id: it.id, kind, d: pts.map((p, n) => `${n ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join("") + "Z" });
              };
              for (const it of project.items) {
                const m = maskOf(project, it);
                if (!m) continue;
                add(it, "masked");
                const g = project.tracks.find((x) => x.id === m.by && x.kind === "group");
                for (const mi of g ? itemsInGroup(project, g.id) : project.items.filter((x) => x.id === m.by)) if (masks.has(mi.id)) add(mi, "mask");
              }
              if (!lines.length) return null;
              const sw = 1.5 / (k * camZoom);
              return (
                <svg className="maskghost" width="100%" height="100%" aria-hidden="true">
                  {/* marching ants: white under black dashes that crawl along the outline */}
                  {lines.map((l) => (
                    <g key={l.id}>
                      <path d={l.d} fill="none" stroke="#fff" strokeWidth={sw} />
                      <path d={l.d} fill="none" stroke="#000" strokeWidth={sw} strokeDasharray={`${4 * sw} ${4 * sw}`}>
                        <animate attributeName="stroke-dashoffset" from="0" to={String(-8 * sw)} dur="0.6s" repeatCount="indefinite" />
                      </path>
                    </g>
                  ))}
                </svg>
              );
            })()}
            {!boardTransitionReady && <LookOverlays project={project} t={frameT} />}
           </div>
          </div>
          {boardTransitionReady && ts?.kind === "board" && tl && <>
            <img className="tsnap board-foreground" src={liveIsA ? boardFgB : boardFgA} alt="" draggable={false}
              style={{ width: project.width, height: project.height, zIndex: liveIsA ? 2 : 1, ...layerCss(liveIsA ? tl.b : tl.a, k) }} />
            <div className="board-transition-overlays" style={{ width: project.width, height: project.height, transform: `scale(${k})` }}>
              <LookOverlays project={project} t={frameT} />
            </div>
          </>}
          {hasActiveVideoLabEffect(rawProject, frameT) && <VideoLabCanvasPreview project={rawProject} t={frameT} />}
          {mbox && !selGroupTrack && (
            <div className="gbox multi" style={{ left: mbox.l, top: mbox.t, width: mbox.w, height: mbox.h }}
              onPointerDown={(e) => { if (e.button !== 0 || ctrlPick(e)) return; const first = project.items.find((i) => i.id === ui.multi[0]); if (first) { e.stopPropagation(); startMove(e, first); } }}
              title={`${ui.multi.length} items`}>
              <b>{ui.multi.length} selected</b>
              <span className="grot" title="Turn them (Shift: 15°)" onPointerDown={startMultiRotate} />
            </div>
          )}
          {selGroupTrack && gbox && (() => {
            const cx = () => { const sr = wrap.current!.querySelector(".stage")!.getBoundingClientRect(); return [sr.left + gbox.l + gbox.w / 2, sr.top + gbox.t + gbox.h / 2] as const; };
            return (
              <div className="gbox" style={{ left: gbox.l, top: gbox.t, width: gbox.w, height: gbox.h }}
                onPointerDown={(e) => { if (e.button === 0 && !ctrlPick(e)) startGroupMove(e, selGroupTrack.id); }}
                onDoubleClick={(e) => {
                  // step inside: pick the item under the pointer
                  const ids = new Set(itemsInGroup(project, selGroupTrack.id).map((i) => i.id));
                  const el = document.elementsFromPoint(e.clientX, e.clientY).map((x) => x.closest<HTMLElement>(".world .obj[data-id]")).find((x) => x && ids.has(x.dataset.id!)) ?? undefined;
                  if (!el) return;
                  // a group inside this one: step into that group first; otherwise pick the item
                  const it = project.items.find((i) => i.id === el.dataset.id)!;
                  const chain = groupChain(project, it).reverse(); // outermost first
                  const next = chain[chain.findIndex((x) => x.id === selGroupTrack.id) + 1];
                  if (next) { select(null); setUI({ inGroup: selGroupTrack.id, selGroup: next.id }); toast(`Inside ${selGroupTrack.name} `); return; }
                  select(it.id); toast(`Editing inside ${selGroupTrack.name}`);
                }}
                title={selGroupTrack.name}>
                <b>{selGroupTrack.name}</b>
                {["nw", "ne", "sw", "se"].map((c) => <i key={c} className={c} onPointerDown={(e) => { const [x, y] = cx(); startGroupScale(e, selGroupTrack.id, x, y); }} />)}
                <span className="grot" title="Rotate (Shift: 15°)" onPointerDown={(e) => { const [x, y] = cx(); startGroupRotate(e, selGroupTrack.id, x, y); }} />
                <button className={"gknob" + (ui.mode3d ? " on" : "")} title={ui.mode3d ? "Back to 2D" : "3D: tilt the whole group"} onPointerDown={(e) => { e.stopPropagation(); setUI({ mode3d: !ui.mode3d }); }}>
                  <Icon name={ui.mode3d ? "cube" : "rect"} size={14} />
                </button>
              </div>
            );
          })()}
          {tl && snapUrl && (!boardTransitionReady || ts?.kind !== "board") && <img className="tsnap" src={snapUrl} alt="" draggable={false}
            style={{ width: project.width, height: project.height, zIndex: liveIsA ? 2 : 0, ...layerCss(liveIsA ? tl.b : tl.a, k) }} />}
          <PathDrawLayer k={k} stage={stageRef} />
          <LineDrawLayer k={k} stage={stageRef} />
          {mhits.map((h) => <div key={h.id} className="mhit" style={{ left: h.left, top: h.top, width: h.width, height: h.height }} />)}
          {marquee && <div className="marquee" style={marquee} />}
          {preview && <div className="multihint pvhint">▶ Previewing {preview.label} · on a loop</div>}
          {ui.multi.length > 1 && <div className="multihint">{ui.multi.length} selected · Ctrl+G to group</div>}
          {/* the grid and snap lines: editing aids, drawn above everything and untouched by the canvas's looks and effects (they never reach the video) */}
          {/* motion paths: above the looks (so nothing roughens their edges) and not cut off at the canvas edge,
              so a path can start off screen (text flying in from outside) */}
          {(() => {
            // every motion path on screen now (so its nodes can be picked like objects); the selected one in full
            const act = shownMotion(project, selected) ?? (ui.pathDraw ? project.items.find((i) => i.id === ui.pathDraw!.motionId) : undefined);
            const sceneItems = board ? itemsForCanvas(project, live) : project.items;
            const all = sceneItems.filter((i) => i.kind === "motion" && (i.id === act?.id || (frameT >= i.start && frameT <= i.end && !itemHidden(project, i))));
            return all.length ? <div className="pathlayer" style={{ width: project.width, height: project.height, transform: `scale(${k})` }}>{all.map((mm) => <MotionOverlay key={mm.id} m={mm} k={k} t={frameT} active={mm.id === act?.id} />)}</div> : null;
          })()}
          {/* selection boxes: above the canvas's looks and screen effects (blur, tint, grain, lens blur never touch them),
              moving with the canvas exactly like the items do */}
          <div className="selworld" style={{ width: project.width, height: project.height, transform: `scale(${k})`, ["--k" as string]: k }}>
           <div style={{ position: "absolute", inset: 0, transformStyle: "flat", transform: innerTransform }}>
            {ui.multi.filter((id) => id !== selected).map((id) => {
              const it = project.items.find((i) => i.id === id);
              const ms = it && itemState(project, it, frameT);
              if (!it || !ms?.visible) return null;
              return <div key={id} className="selbox multi" style={{ left: ms.x - it.w / 2, top: ms.y - it.h / 2, width: it.w, height: it.h, transform: xf(ms), borderRadius: it.kind === "ellipse" ? "50%" : it.radius ?? 0 }} />;
            })}
            {/* the edit-mode switch: 2D → 3D → corner pin, plus Slice for Bento grids;
                its icon shows where the next click goes. It sits by the item's top-right on screen, upright and always the same
                size, however the item is turned, tilted, scaled or pinned. */}
            {sel && sel.kind !== "motion" && sel.kind !== "line" && selState?.visible && ui.cropping !== sel.id && ui.multi.length < 2 && (() => {
              const cur = ui.pinning === sel.id ? "pin" : sel.kind === "bento" && ui.bentoSlice === sel.id ? "slice" : ui.mode3d ? "3d" : "2d";
              const modes = sel.kind === "bento" ? ["2d", "3d", "pin", "slice"] as const : ["2d", "3d", ...(PINNABLE(sel) ? ["pin"] as const : [])] as const;
              const currentIndex = modes.findIndex((mode) => mode === cur);
              const next = modes[(Math.max(0, currentIndex) + 1) % modes.length];
              const tip = {
                "2d": "Back to 2D",
                "3d": "Switch to 3D: rotate on every axis with the gimbal",
                pin: "Corner pin: drag each corner on its own",
                slice: "Slice grid: swipe to cut, drag dividers to resize or merge",
              }[next];
              // the same spot as always, right beside the rotate stick (it follows the item there), but upright and one size
              const modelFrame = sel.kind === "model";
              const sk = k * Math.max(0.02, Math.abs(modelFrame ? 1 : selState.scale));
              const knobState = modelFrame ? { ...selState, rx: 0, ry: 0, rz: 0, scale: 1 } : selState;
              const [cx, cy] = screenPoint(knobState, 23 / sk, -sel.h / 2 - 40 / sk);
              return (
                <button className={"modeknob" + (cur !== "2d" ? " on" : "")} title={tip} aria-label={tip}
                  style={{ left: cx - 11 / k, top: cy - 11 / k }}
                  onPointerDown={(e) => { e.stopPropagation(); setUI({ mode3d: next === "3d", pinning: next === "pin" ? sel.id : null, bentoSlice: next === "slice" ? sel.id : null }); }}>
                  <Icon name={cur === "3d" ? "cube" : cur === "pin" ? "pin" : cur === "slice" ? "scissors" : "rect"} size={16} />
                </button>
              );
            })()}
            {/* motion tracking: the tracker's points on the video, to place and drag */}
            {sel?.kind === "video" && ui.tracking?.itemId === sel.id && ui.multi.length < 2 && <TrackOverlay item={sel} k={k} />}
            {/* corner pin: its corners while pinning; just the pinned outline otherwise */}
            {sel && PINNABLE(sel) && selState?.visible && ui.multi.length < 2 && (ui.pinning === sel.id || isPinned(sel)) && (
              <PinEditor item={sel} s={selState} k={k} edit={ui.pinning === sel.id} onGuides={setGuides} />
            )}
            {sel && sel.kind !== "model" && sel.kind !== "motion" && !(sel.kind === "line" && (sel.line?.pts.length ?? 0) < 2) &&
              !(sel.kind === "bento" && (ui.pinning === sel.id || isPinned(sel))) && selState?.visible && ui.cropping !== sel.id && (
              <div
                className={"selbox" + (ui.pinning === sel.id ? " pinning" : "")}
                style={{
                  left: selState.x - sel.w / 2, top: selState.y - sel.h / 2, width: sel.w, height: sel.h,
                  transform: xf(selState),
                  borderRadius: sel.kind === "ellipse" ? "50%" : sel.kind === "text" ? (sel.textBg ? sel.radius ?? 0 : 0) : sel.radius ?? 0,
                  // the box is scaled with the item: undo that for its lines and handles
                  ["--k" as string]: k * Math.max(0.02, Math.abs(selState.scale)),
                }}
              >
                {ui.pinning !== sel.id && <>
                {["nw", "ne", "sw", "se"].map((c) => <i key={c} className={c} title="Drag to resize from the centre · keeps the shape (Shift: free)" onPointerDown={(e) => startResize(e, c)} />)}
                {(sel.kind === "text" ? ["e", "w"] : ["n", "s", "e", "w"]).map((c) => <i key={c} className={"edge " + c} title={sel.kind === "text" ? "Drag to set the text width" : "Drag to stretch from the centre"} onPointerDown={(e) => startResize(e, c)} />)}
                <span className="rot" title="Rotate (Shift: 15°)" onPointerDown={startRotate} />
                </>}

              </div>
            )}
            {ui.mode3d && sel?.kind === "model" && selState?.visible && ui.multi.length < 2 && (
              <Gizmo3D itemId={sel.id} s={selState} k={k * camZoom} />
            )}
           </div>
          </div>
          {/* a selected line: its points, to drag, add and delete */}
          {sel?.line && !ui.lineTool && ui.multi.length < 2 && (
            <div className="pathlayer linelayer" style={{ width: project.width, height: project.height, transform: `scale(${k})` }}>
              <LineEditor project={project} item={sel} t={frameT} k={k} />
            </div>
          )}
          <div className="aidlayer" style={{ width: project.width, height: project.height, transform: `scale(${k})`, ["--k" as string]: k }}>
            <GridOverlay project={project} k={k} />
            {guides.v != null && <div className="guide" style={{ left: guides.v, top: 0, bottom: 0, width: 2 }} />}
            {guides.h != null && <div className="guide" style={{ top: guides.h, left: 0, right: 0, height: 2 }} />}
          </div>
          {/* screen looks stay inside the canvas (on the board nothing else trims them) */}
          <div className="fxbox">
          {project.effects.filter((f) => frameT >= f.start && frameT < f.end && f.kind === "paper").map((f) => (
            <PaperFxOverlay key={f.id} effect={f} width={project.width} height={project.height} amount={amountAt(f, frameT)} />
          ))}
          {project.effects.filter((f) => frameT >= f.start && frameT < f.end && ["grain", "vhs", "vignette", "lensBlur"].includes(f.kind)).map((f) => (
            <div key={f.id} className={"fx " + ({ grain: "grain", vhs: "vhs", vignette: "vig", lensBlur: "blur" } as Record<string, string>)[f.kind]} style={fxStyle(f, k, frameT)} />
          ))}
          </div>
        </div>
      </div>
      {rotChip && <div className="rotchip" aria-live="polite">{rotChip}</div>}
      {cropItem && (
        <div className="cropbar" onPointerDown={(e) => e.stopPropagation()}>
          <span>Drag to move the {cropItem.kind === "video" ? "video" : "image"} · scroll to zoom</span>
          <div className="cropzoom"><Fader value={cropItem.imgZoom ?? 1} min={0.2} max={6} onChange={zoomImg} def={1} label="Image zoom" title="Image zoom · double-click resets" /></div>
          <button className="chip" onClick={() => edit((p) => { const it = p.items.find((i) => i.id === cropItem.id)!; it.imgX = 0; it.imgY = 0; it.imgZoom = 1; })}>Reset</button>
          <button className="chip on" onClick={() => setUI({ cropping: null })}>Done</button>
        </div>
      )}
      {ui.mode3d && sel && selState?.visible && <RotationGimbal itemId={sel.id} s={selState} onExit={() => setUI({ mode3d: false })} />}
      {ui.mode3d && !sel && selGroupTrack && <RotationGimbal itemId={null} trackId={selGroupTrack.id} s={groupValues(selGroupTrack, frameT)} onExit={() => setUI({ mode3d: false })} />}
      {(() => {
        const bar = (
          <>
        <span className="chip canvas-dim" aria-label="Canvas dimensions">
          {project.width}×{project.height}
        </span>
        {board && cam
          ? <button className="chip" title="Show every canvas" onClick={() => setCam(fitCam(rawProject, wsize.w, wsize.h))}>Board · {Math.round(k * 100)}%</button>
          : zoomed ? <button className="chip on" title="Back to fit" onClick={() => setVz({ z: 1, x: 0, y: 0 })}>{Math.round(k * 100)}% · Fit</button>
          : <span className="chip">Fit · {Math.round(k * 100)}%</span>}
        <span className="sp" />
        <GridButton />
        <ViewSwitcher />
        <button className={"ib" + (ui.canvasResizeLocked ? " on" : "")} title={ui.canvasResizeLocked ? "Unlock canvas section size" : "Lock canvas section size"} aria-label={ui.canvasResizeLocked ? "Unlock canvas section size" : "Lock canvas section size"} aria-pressed={!!ui.canvasResizeLocked}
          onClick={() => {
            const s = useStore.getState();
            if (s.ui.canvasResizeLocked) s.setUI({ canvasResizeLocked: false });
            else s.setUI({ canvasResizeLocked: true, viewK: 1 });
          }}>
          <Icon name={ui.canvasResizeLocked ? "lock" : "unlock"} />
        </button>
        <button className="ib" title={fullscreen ? "Exit fullscreen preview" : "Fullscreen preview"} aria-label={fullscreen ? "Exit fullscreen preview" : "Fullscreen preview"} onClick={toggleFullscreen}>
          <Icon name={fullscreen ? "shrink" : "expand"} />
        </button>
        <button className={"ib" + (orbit ? " on" : "")} title="3D orbit view" onClick={() => setOrbit(!orbit)}><Icon name="cube" /></button>
          </>
        );
        // phones: these sit in the play bar under the tracks, so the video gets this row too
        if (!stacked) return <div className="vbar">{bar}</div>;
        // phones: onion skin, grid and 3D view are in the menu; only a way back to fit when zoomed in (or on the board)
        return board && cam ? <button className="chip vfit" onClick={() => setCam(fitCam(rawProject, wsize.w, wsize.h))}>Board · {Math.round(k * 100)}%</button>
          : zoomed ? <button className="chip on vfit" title="Back to fit" onClick={() => setVz({ z: 1, x: 0, y: 0 })}>{Math.round(k * 100)}% · Fit</button> : null;
      })()}
    </motion.section>
  );
}

/**
 * The hand's mini map: the whole canvas small, its items as little blocks, and a frame showing the part of it in
 * view. Tap or drag on it to go there.
 */
function CanvasPeek({ project, t, k, vz, size, kFit, setVz }: { project: Project; t: number; k: number; vz: { z: number; x: number; y: number }; size: { w: number; h: number }; kFit: number; setVz: (v: { z: number; x: number; y: number }) => void }) {
  const M = 104, s = M / Math.max(project.width, project.height);
  const mw = project.width * s, mh = project.height * s;
  // where the canvas sits in the view (it's centred, then moved by vz), and so which part of it is in view
  const left = (size.w - project.width * k) / 2 + vz.x, top = (size.h - project.height * k) / 2 + vz.y;
  const vx0 = (0 - left) / k, vy0 = (0 - top) / k, vx1 = (size.w - left) / k, vy1 = (size.h - top) / k;
  const go = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const at = (ev: { clientX: number; clientY: number }) => {
      const px = Math.min(Math.max((ev.clientX - r.left) / s, 0), project.width), py = Math.min(Math.max((ev.clientY - r.top) / s, 0), project.height);
      // put that point of the canvas in the middle of the view
      setVz({ z: vz.z, x: size.w / 2 - px * k - (size.w - project.width * k) / 2, y: size.h / 2 - py * k - (size.h - project.height * k) / 2 });
    };
    e.preventDefault(); e.stopPropagation(); at(e);
    const mv = (ev: PointerEvent) => at(ev);
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  };
  void kFit;
  const items = project.items.filter((it) => it.kind !== "audio" && it.kind !== "camera" && t >= it.start && t < it.end);
  return (
    <div className="peek" style={{ width: mw, height: mh, background: project.background }} onPointerDown={go} title="Where you are on the canvas · tap or drag to go somewhere">
      {items.map((it) => {
        const st = itemState(project, it, t);
        if (!st.visible) return null;
        const w = Math.max(2, it.w * Math.abs(st.scale) * s), h = Math.max(2, it.h * Math.abs(st.scale) * s);
        const fill = /^#[0-9a-f]{3,8}$/i.test(it.fill) ? it.fill : it.kind === "text" ? it.color ?? "#888" : "#8a8a8a";
        return <i key={it.id} style={{ left: st.x * s - w / 2, top: st.y * s - h / 2, width: w, height: h, background: fill, opacity: 0.85 * st.opacity, transform: st.rz ? `rotate(${st.rz}deg)` : undefined }} />;
      })}
      <b style={{ left: vx0 * s, top: vy0 * s, width: (vx1 - vx0) * s, height: (vy1 - vy0) * s }} />
    </div>
  );
}
