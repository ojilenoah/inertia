import { useEffect, useState } from "react";
import type { MouseEvent } from "react";
import { createPortal } from "react-dom";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Icon } from "./Icon";
import { useStore } from "./store";

type EyeDropper = { open: () => Promise<{ sRGBHex: string }> };
type EyeDropperConstructor = new () => EyeDropper;
type ScreenCapture = { url: string; width: number; height: number; pixels: Uint8ClampedArray };
type NativeScreenCapture = { width: number; height: number; pixels: string };

function eyeDropperConstructor(): EyeDropperConstructor | undefined {
  return (window as Window & { EyeDropper?: EyeDropperConstructor }).EyeDropper;
}

async function captureScreen(): Promise<ScreenCapture> {
  if (isTauri()) {
    const captured = await invoke<NativeScreenCapture>("capture_screen");
    const encodedPixels = atob(captured.pixels);
    const pixels = new Uint8ClampedArray(encodedPixels.length);
    for (let index = 0; index < encodedPixels.length; index++) {
      pixels[index] = encodedPixels.charCodeAt(index);
    }
    const canvas = document.createElement("canvas");
    canvas.width = captured.width;
    canvas.height = captured.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not read pixels from the shared screen");
    const image = context.createImageData(captured.width, captured.height);
    image.data.set(pixels);
    context.putImageData(image, 0, 0);
    return { url: canvas.toDataURL("image/png"), width: captured.width, height: captured.height, pixels };
  }
  if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("This desktop runtime doesn't provide screen capture");
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  const video = document.createElement("video");
  video.muted = true;
  const ready = new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error(video.error?.message ?? "Could not read the shared screen"));
  });
  video.srcObject = stream;
  try {
    await ready;
    await video.play();
    const width = video.videoWidth, height = video.videoHeight;
    if (!width || !height) throw new Error("The shared screen has no readable pixels");
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not read pixels from the shared screen");
    context.drawImage(video, 0, 0, width, height);
    return { url: canvas.toDataURL("image/png"), width, height, pixels: context.getImageData(0, 0, width, height).data };
  } finally {
    stream.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
  }
}

export function ScreenColorPickerButton({ onPick, className = "" }: { onPick: (color: string) => void; className?: string }) {
  const [capture, setCapture] = useState<ScreenCapture | null>(null);
  useEffect(() => {
    if (!capture) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCapture(null);
    };
    addEventListener("keydown", closeOnEscape);
    return () => removeEventListener("keydown", closeOnEscape);
  }, [capture]);

  const pick = async () => {
    try {
      if (isTauri()) {
        setCapture(await captureScreen());
        return;
      }
      const EyeDropper = eyeDropperConstructor();
      if (EyeDropper) {
        const { sRGBHex } = await new EyeDropper().open();
        useStore.getState().checkpoint();
        onPick(sRGBHex);
      } else {
        setCapture(await captureScreen());
      }
    } catch (error) {
      if (error instanceof DOMException && ["AbortError", "NotAllowedError"].includes(error.name)) return;
      useStore.getState().toast(`Couldn't pick a colour: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const pickFromCapture = (event: MouseEvent<HTMLImageElement>) => {
    if (!capture) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = Math.min(capture.width - 1, Math.max(0, Math.floor((event.clientX - bounds.left) * capture.width / bounds.width)));
    const y = Math.min(capture.height - 1, Math.max(0, Math.floor((event.clientY - bounds.top) * capture.height / bounds.height)));
    const offset = (y * capture.width + x) * 4;
    const hex = Array.from(capture.pixels.slice(offset, offset + 3), (channel) => channel.toString(16).padStart(2, "0")).join("");
    useStore.getState().checkpoint();
    onPick(`#${hex}`);
    setCapture(null);
  };
  return (
    <>
      <button type="button" className={`screen-color-picker ${className}`} title="Pick a colour from the screen" aria-label="Pick a colour from the screen" onClick={pick}>
        <Icon name="eyedropper" size={13} />
      </button>
      {capture && createPortal(
        <div className="screen-pick-overlay" role="dialog" aria-modal="true" aria-label="Choose a screen colour" onClick={(event) => {
          if (event.target === event.currentTarget) setCapture(null);
        }}>
          <div className="screen-pick-dialog">
            <p>Click a colour in the captured screen · Esc to cancel</p>
            <img className="screen-pick-image" src={capture.url} alt="Captured screen; click a pixel to choose its colour" onClick={pickFromCapture} />
            <button type="button" className="chip" onClick={() => setCapture(null)}>Cancel</button>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
