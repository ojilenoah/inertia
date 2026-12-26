import { MaskPicker } from "./MaskPick";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { anim } from "./anim";
import { addKey, fmtClock, splitItem } from "@moshion/engine";
import { deleteSelection, isVertical, useStore } from "./store";
import { Viewer } from "./Viewer";
import { Assets } from "./Assets";
import { syncPresets } from "./presets";
import { syncBrand } from "./brand";
import { loadBrandFonts } from "./fontfiles";
import { copyKeyframe, copyStyle, copyPickedKeys, copySelection, deletePickedKeys, duplicateGroup, duplicateSelection, hasSelectionClipboard, nudge, pasteKeyframe, pastePickedKeys, pasteSelection, pasteStyle, toggleLock, addMarker, loopIn, loopOut, groupSelection, ungroupSelection } from "./editing";
import { mergeItemsIntoShape } from "./bake";
import { Home } from "./Home";
import { TitleBar, hasTitleBar } from "./TitleBar";
import { installTouch } from "./touch";
import { installSystemBars, setBarsDark } from "./systembars";
import { PhoneDim } from "./PhoneDim";
import { ConfirmBubble, askConfirm } from "./Confirm";
import { ExportDialog } from "./Export";
import { openNewerCopy, putProject, restorePictures, startLibrarySync, syncWithDisk } from "./library";
import { diskInit } from "./disk";
import { Timeline, addChannelKey, channelProps, chLabel } from "./Timeline";
import { Header, PlayerBar, Rail } from "./Panels";
import { ViewSwitcher } from "./Panels";
import { applyUiScale, isStacked, useWindowSize } from "./layout";
import { EditPanel, TrackBar } from "./EditPanel";
import { Tooltips } from "./Tooltips";
import { CanvasMenu, layer } from "./CanvasMenu";
import { openProject, saveProject, startAutosave } from "./persist";
import "./styles.css";

function useLayoutVars(vertical: boolean, aspect: number, f = 1, split: number | null = null, toolsBelowCanvas = false, framed = false) {
  const size = useWindowSize();
  const height = size.h - (framed ? 32 : 0);
  // upright phone: the video takes the full width, up to a bit under half the height
  // (no top bar there, and the tools sit beside the video)
  const auto = Math.min((height - 6) * 0.6, (size.w - 6 - 49 - 43) / aspect); // tools on the left, play controls on the right
  const sh = Math.round(Math.max(120, Math.min(height - 160, split != null ? (height - 6) * split : auto)));
  const vwCap = Math.max(200, Math.min(size.w * 0.75, size.w - 46 - 320));
  const vw = Math.round(Math.min(vwCap, Math.max(200, Math.min(vwCap, (height - 6 - 34) * aspect) * f)));
  const rows = height - 6;
  // horizontal: the video row takes ~58% of the height, the timeline the rest
  // wide videos: the video sits in a column beside the tracks; Media (when open) goes under it
  let hw = Math.round(Math.min(size.w - 320, Math.max(280, Math.max(360, size.w * 0.6) * f)));
  if (toolsBelowCanvas) hw += 46;
  let vh = Math.round(hw / aspect + 34);
  const reserved = toolsBelowCanvas ? (framed ? 193 : 196) : 190;
  const maxVh = Math.max(140, rows - reserved);
  if (vh > maxVh) { vh = maxVh; hw = Math.round((vh - 34) * aspect); }
  vh = Math.max(vh, 140);
  return { ["--vw" as string]: `${vw}px`, ["--hw" as string]: `${hw}px`, ["--vh" as string]: `${vh}px`, ["--sh" as string]: `${sh}px`, vertical, stacked: isStacked(size.w, size.h) } as const;
}

function CanvasResizeHandle({ side, scale, locked }: { side: "left" | "right"; scale: number; locked: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const handle = ref.current;
    const ws = handle?.parentElement;
    const viewer = ws?.querySelector<HTMLElement>(".viewer");
    if (!handle || !ws || !viewer) return;
    const place = () => {
      const wr = ws.getBoundingClientRect(), vr = viewer.getBoundingClientRect();
      handle.style.left = `${(side === "right" ? vr.left - 3 : vr.right) - wr.left}px`;
      handle.style.top = `${vr.top - wr.top}px`;
      handle.style.height = `${vr.height}px`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(ws); observer.observe(viewer);
    addEventListener("resize", place);
    return () => { observer.disconnect(); removeEventListener("resize", place); };
  }, [side, scale]);
  const resize = (delta: number) => {
    const s = useStore.getState();
    if (s.ui.canvasResizeLocked) return;
    s.setUI({ viewK: Math.min(2.5, Math.max(0.35, (s.ui.viewK ?? 1) + delta)) });
  };
  return (
    <div ref={ref} role="separator" aria-label="Resize canvas section" aria-orientation="vertical" aria-valuemin={35} aria-valuemax={250} aria-valuenow={Math.round(scale * 100)} tabIndex={0}
      className={"vresize " + (side === "right" ? "l" : "r") + (locked ? " locked" : "")}
      title={locked ? "Canvas section scale locked" : "Drag to resize the canvas section · double-click for the automatic size"}
      onDoubleClick={() => { if (!locked) useStore.getState().setUI({ viewK: 1 }); }}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault(); e.stopPropagation();
        const dir = side === "right" ? -1 : 1;
        resize((e.key === "ArrowRight" ? 1 : -1) * dir * 0.05);
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || locked) return;
        e.preventDefault();
        const ws = e.currentTarget.parentElement;
        const sec = ws?.querySelector<HTMLElement>(".viewer")?.getBoundingClientRect();
        if (!sec) return;
        const x0 = e.clientX, f0 = useStore.getState().ui.viewK ?? 1, dir = side === "right" ? -1 : 1;
        const mv = (ev: PointerEvent) => useStore.getState().setUI({ viewK: Math.min(2.5, Math.max(0.35, f0 * (sec.width + (ev.clientX - x0) * dir) / sec.width)) });
        const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); };
        addEventListener("pointermove", mv); addEventListener("pointerup", up);
      }}>
    </div>
  );
}

function usePlayback() {
  const playing = useStore((s) => s.playing);
  useEffect(() => {
    if (!playing) return;
    let raf = 0, last = performance.now();
    const tick = (now: number) => {
      const { t, project, setT, setUI, ui } = useStore.getState();
      let nt = t + (now - last) / 1000; last = now;
      if (nt >= project.duration) nt = 0;
      const lp = useStore.getState().ui.loop;
      if (lp?.on && lp.b > lp.a && (nt >= lp.b || nt < lp.a - 0.05)) nt = lp.a;
      setT(nt);
      const W = 1000; // keep the playhead in view when it runs off the right edge
      const px = (nt - ui.viewStart) * ui.pps;
      if (px < 0 || px > W) setUI({ viewStart: Math.max(0, nt - 20 / ui.pps) });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
}

function useShortcuts() {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      // only real typing fields swallow keys; sliders and buttons keep the shortcuts working
      if (useStore.getState().ui.view === "home") return;
      if ((e.target as HTMLElement).closest('input:not([type="range"]):not([type="checkbox"]):not([type="color"]),textarea,[contenteditable]')) return;
      const s = useStore.getState();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey && e.key.toLowerCase() === "c") {
        if (s.ui.keySel?.length) { e.preventDefault(); copyPickedKeys(); return; }
        const groupId = s.ui.selGroup ?? (s.ui.selTracks.length === 1 ? s.ui.selTracks[0] : null);
        const hasSelectedGroup = groupId && s.project.tracks.some((track) => track.id === groupId && track.kind === "group");
        if (hasSelectedGroup || s.ui.multi.length || s.selected) { e.preventDefault(); copySelection(); return; }
      }
      if (mod && !e.altKey && e.key.toLowerCase() === "v") {
        if (hasSelectionClipboard()) { e.preventDefault(); pasteSelection(); return; }
        if (pastePickedKeys()) { e.preventDefault(); return; }
      }
      if ((e.key === "Delete" || e.key === "Backspace") && s.ui.keySel?.length) { e.preventDefault(); deletePickedKeys(); return; }
      if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? s.redo() : s.undo(); return; }
      if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); s.redo(); return; }
      if (mod && (e.code === "BracketRight" || e.code === "BracketLeft") && s.selected) {
        e.preventDefault();
        const fwd = e.code === "BracketRight";
        layer(s.selected, fwd ? (e.shiftKey ? "front" : "forward") : (e.shiftKey ? "back" : "backward"));
        return;
      }
      if (mod && e.key.toLowerCase() === "d") {
        const groupId = s.ui.selGroup ?? (s.ui.selTracks.length === 1 ? s.ui.selTracks[0] : null);
        if (groupId && s.project.tracks.some((track) => track.id === groupId && track.kind === "group")) {
          e.preventDefault(); duplicateGroup(); return;
        }
        if (s.ui.multi.length > 1) { e.preventDefault(); duplicateSelection(s.ui.multi); return; }
        if (s.selected) { e.preventDefault(); duplicateSelection([s.selected]); return; }
      }
      if (mod && e.altKey && e.key.toLowerCase() === "c") { e.preventDefault(); copyStyle(); return; }
      if (mod && e.altKey && e.key.toLowerCase() === "v") { e.preventDefault(); pasteStyle(); return; }
      if (!mod && e.altKey && e.key.toLowerCase() === "c") { e.preventDefault(); copyKeyframe(); return; }
      if (!mod && e.altKey && e.key.toLowerCase() === "v") { e.preventDefault(); pasteKeyframe(); return; }
      // Ctrl+S saves the project where it lives (no file window); Ctrl+Shift+S saves a copy as a .moshion file
      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (e.shiftKey) { saveProject(true); return; }
        const p = s.project;
        putProject(p).then(() => { useStore.setState({ savedProject: p }); s.toast("Saved"); }).catch(() => s.toast("Couldn't save — try again"));
        return;
      }
      if (mod && e.key.toLowerCase() === "o") { e.preventDefault(); openProject(); return; }
      // Ctrl+Shift+L: lock / unlock the selected items (one or many)
      if (mod && e.shiftKey && e.key.toLowerCase() === "l") { e.preventDefault(); toggleLock(); return; }
      if (mod && e.key.toLowerCase() === "g") {
        e.preventDefault();
        if (e.shiftKey) ungroupSelection(); else groupSelection();
        return;
      }
      if (s.ui.editingText) return;
      if (s.ui.wheel && e.key !== "Delete" && e.key !== "Backspace") return;
      const fps = s.project.fps;
      switch (e.key) {
        case " ": e.preventDefault(); s.togglePlay(); break;
        case "Home": s.setT(0); break;
        // arrows nudge the selected items (Shift: 10px); with nothing selected (or Alt) they step the playhead
        case "ArrowRight": if (e.altKey || !nudge(e.shiftKey ? 10 : 1, 0)) s.setT(s.t + (e.shiftKey ? 1 : 1 / fps)); e.preventDefault(); break;
        case "ArrowLeft": if (e.altKey || !nudge(e.shiftKey ? -10 : -1, 0)) s.setT(s.t - (e.shiftKey ? 1 : 1 / fps)); e.preventDefault(); break;
        case "ArrowUp": if (nudge(0, e.shiftKey ? -10 : -1)) e.preventDefault(); break;
        case "ArrowDown": if (nudge(0, e.shiftKey ? 10 : 1)) e.preventDefault(); break;
        case ",": s.setT(s.t - 1 / fps); break;
        case ".": s.setT(s.t + 1 / fps); break;
        case "m": addMarker(); break;
        case "i": loopIn(); break;
        case "o": loopOut(); break;
        case "l": {
          const lp = s.ui.loop;
          if (lp) s.setUI({ loop: { ...lp, on: !lp.on } });
          else { const it = s.project.items.find((i) => i.id === s.selected); s.setUI({ loop: { a: it?.start ?? 0, b: it?.end ?? s.project.duration, on: true } }); }
          s.toast(lp?.on ? "Loop off" : "Loop on");
          break;
        }
        case "v": s.setUI({ tool: "select", hand: false }); break;
        case "h": s.setUI({ hand: !s.ui.hand, pinning: null, ctx: null }); s.toast(s.ui.hand ? "Select" : "Hand: drag to move around, scroll to zoom"); break;
        case "b": {
          if (!mod && !e.altKey && s.ui.multi.length > 1) {
            e.preventDefault();
            const ids = [...s.ui.multi];
            askConfirm({ clientX: innerWidth / 2, clientY: innerHeight / 2 }, `Merge ${ids.length} items into one shape?`, () => { void mergeItemsIntoShape(ids); }, "Merge", false);
          }
          break;
        }
        case "r": s.setUI({ tool: "ripple" }); break;
        case "n": s.setUI({ snap: !s.ui.snap }); break;
        case "g": s.setUI({ grid: !s.ui.grid }); break;
        case "c": s.setUI({ graph: !s.ui.graph }); break;
        case "=": case "+": s.setUI({ pps: Math.min(s.ui.pps * 2, 6e6) }); break;
        case "-": s.setUI({ pps: Math.max(s.ui.pps / 2, 2) }); break;
        case "s": {
          const it = s.project.items.find((i) => i.id === s.selected) ?? s.project.items.find((i) => s.t > i.start && s.t < i.end);
          if (it && s.t > it.start && s.t < it.end) { s.edit((p) => { const b = splitItem(p, it.id, s.t); if (b) s.select(b.id); }); s.toast(`Split ${it.name} at ${fmtClock(s.t)}`); }
          break;
        }
        case "k": {
          const it = s.project.items.find((i) => i.id === s.selected);
          if (it) { s.edit((p) => { const d = p.items.find((i) => i.id === it.id)!; if (!addChannelKey(d, s.ui.graphProp, s.t - d.start)) channelProps(d, s.ui.graphProp).forEach((pp) => addKey(d, pp, s.t - d.start)); }); s.toast(`${chLabel(s.ui.graphProp)} key added`); }
          break;
        }
        case "Delete": case "Backspace": {
          if (!s.selected && !s.ui.multi.length) break;
          e.preventDefault();
          deleteSelection();
          break;
        }
        case "Escape": s.select(null); break;
      }
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, []);
}

export function Editor() {
  const project = useStore((s) => s.project);
  const selectedId = useStore((s) => s.selected);
  const ui = useStore((s) => s.ui);
  const vertical = isVertical(project);
  const aspect = project.width / project.height;
  const cinema = !vertical && aspect >= 2.2;
  const widescreen = !vertical && aspect >= 1.5;
  const framed = hasTitleBar();
  const { vertical: _v, stacked, ...vars } = useLayoutVars(vertical, aspect, ui.viewK ?? 1, ui.phoneVid ?? null, widescreen, framed);
  usePlayback();
  useShortcuts();
  useEffect(() => startAutosave(), []);
  // the quick-save copy may be older than the library's (it can't hold big projects): open the newer one
  useEffect(() => { restorePictures().catch(() => {}).finally(() => openNewerCopy().catch(() => {})); }, []);
  useEffect(() => startLibrarySync(), []);
  // the browser's Back button (or a mouse's back button) asks before leaving the app
  useEffect(() => {
    let leaving = false;
    history.pushState({ moshion: 1 }, "");
    const pop = () => {
      if (leaving) return;
      history.pushState({ moshion: 1 }, "");
      useStore.getState().setUI({ leaveAsk: true });
    };
    const leave = () => { leaving = true; putProject(useStore.getState().project).finally(() => history.go(-2)); };
    addEventListener("popstate", pop);
    addEventListener("moshion-leave", leave);
    return () => { removeEventListener("popstate", pop); removeEventListener("moshion-leave", leave); };
  }, []);
  // projects saved as files (Documents/Moshion, or the folder picked in the browser)
  useEffect(() => {
    diskInit().then(async () => {
      await syncWithDisk();
      await syncBrand();
      await loadBrandFonts().catch((error) => useStore.getState().toast(`Couldn't load custom fonts: ${error instanceof Error ? error.message : String(error)}`));
    }).catch(() => {});
    syncPresets();
  }, []);
  // the project you had open before this update joins the library, so it shows up under "Your projects"
  useEffect(() => {
    try {
      if (localStorage.getItem("moshion.library.v1")) return;
      localStorage.setItem("moshion.library.v1", "1");
      if (Object.keys(localStorage).some((k) => k.startsWith("moshion.autosave.v1"))) putProject(useStore.getState().project).catch(() => {});
    } catch { /* storage unavailable */ }
  }, []);
  // upright phone: stacked, the video on top; otherwise side by side
  const layout = stacked ? "s-top" : `${vertical ? "v" : "h"}-${ui.side}`;
  const media = stacked ? ui.assets : ui.assets || !vertical;
  const [mediaLayout, setMediaLayout] = useState(media);
  useEffect(() => { if (media) setMediaLayout(true); }, [media]);
  const mediaInLayout = media || mediaLayout;
  // touch screens: long-press, double-tap, two-finger gestures and the sticky modifier keys
  useEffect(() => installTouch(), []);
  // Android: keep clear of the status and navigation bars, with their icons matching the theme
  useEffect(() => installSystemBars(), []);
  useEffect(() => setBarsDark(ui.theme === "dark"), [ui.theme]);
  useEffect(() => applyUiScale(ui.uiScale ?? 1), [ui.uiScale]);
  return (
    <MotionConfig reducedMotion="user">
    <div className={"mo" + (framed ? " framed" : "") + (stacked ? " phone" : "") + (stacked && (ui.panel || ui.ctx) ? " dimmed" : "") + (stacked && (selectedId || ui.selGroup) ? " selbar" : "")} data-theme={ui.theme} style={vars as React.CSSProperties} onContextMenu={(e) => e.preventDefault()}>
      {framed && <TitleBar />}
      <AnimatePresence initial={false} mode="wait">
      {ui.view === "home" ? <Home key="home" /> : ui.view === "edit" || ui.view === "board" ? (
        <motion.div key="workspace" {...anim.page} className={"ws " + layout + (mediaInLayout ? " am" : "") + (cinema ? " cinema" : "") + (widescreen ? " widescreen" : "") + (framed && !stacked ? " appbar" : "")}>
          {!stacked && !framed && <Header />}
          <Viewer />
          {!stacked && <CanvasResizeHandle side={ui.side} scale={ui.viewK ?? 1} locked={!!ui.canvasResizeLocked} />}
          <Rail />
          <AnimatePresence initial={false} onExitComplete={() => { if (!media) setMediaLayout(false); }}>
            {media && <Assets key="media" />}
          </AnimatePresence>
          <Timeline />
          {stacked && <PlayerBar />}
          {/* phones: the handle on the gap between the video and the tracks: drag for more of either (double-tap: automatic) */}
          {stacked && <div className="tsplit" title="Drag to resize"
            onDoubleClick={() => useStore.getState().setUI({ phoneVid: null })}
            onPointerDown={(e) => {
              e.preventDefault(); e.stopPropagation();
              const ws = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
              const mv = (ev: PointerEvent) => useStore.getState().setUI({ phoneVid: Math.round(Math.min(0.85, Math.max(0.15, (ev.clientY - ws.top) / ws.height)) * 1000) / 1000 });
              const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); };
              addEventListener("pointermove", mv); addEventListener("pointerup", up);
            }}><i /></div>}
        </motion.div>
      ) : (
        <motion.div key={ui.view} {...anim.page} className={"nodeview" + (framed ? " appbar" : "")}>
          {!stacked && !framed && <Header />}
          <div className="placeholder">{ui.view === "nodes" ? "Nodes view — transitions between items are built here (next milestone)." : "Board view — every scene on one infinite canvas (next milestone)."}</div>
          <Rail />
          <div className="nodebar"><ViewSwitcher /></div>
        </motion.div>
      )}
      </AnimatePresence>
      {stacked && <PhoneDim />}
      <Tooltips />
      <CanvasMenu />
      <MaskPicker />
      <TrackBar />
      <EditPanel />
      <ExportDialog />
      <ConfirmBubble />
      <AnimatePresence>{ui.leaveAsk && (
        <motion.div {...anim.fade} className="xback" onPointerDown={(e) => { if (e.target === e.currentTarget) useStore.getState().setUI({ leaveAsk: false }); }}>
          <motion.div {...anim.sheet} className="xbox" style={{ width: 320 }}>
            <div className="xhead"><b>Leave Inertia?</b></div>
            <div className="xrow"><span>Your project is saved. Going back leaves the app.</span></div>
            <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
              {ui.view !== "home" && <button className="hlink" onClick={() => useStore.getState().setUI({ leaveAsk: false, view: "home", panel: null })}>Go to projects</button>}
              <span className="sp" />
              <button className="hlink" onClick={() => dispatchEvent(new Event("moshion-leave"))}>Leave</button>
              <button className="hcreate" autoFocus onClick={() => useStore.getState().setUI({ leaveAsk: false })}>Stay</button>
            </div>
          </motion.div>
        </motion.div>
      )}</AnimatePresence>
      <AnimatePresence>
        {ui.toast && (
          <motion.div key={ui.toast} className="toast" initial={{ opacity: 0, y: 12, x: "-50%" }} animate={{ opacity: 1, y: 0, x: "-50%" }} exit={{ opacity: 0, y: 8, x: "-50%" }} transition={{ type: "spring", stiffness: 500, damping: 34 }}>
            {ui.toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
    </MotionConfig>
  );
}
