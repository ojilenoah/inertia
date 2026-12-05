import { useStore } from "./store";

type EyeDropper = { open: () => Promise<{ sRGBHex: string }> };
type EyeDropperConstructor = new () => EyeDropper;

function eyeDropperConstructor(): EyeDropperConstructor | undefined {
  return (window as Window & { EyeDropper?: EyeDropperConstructor }).EyeDropper;
}

export function ScreenColorPickerButton({ onPick, className = "" }: { onPick: (color: string) => void; className?: string }) {
  const pick = async () => {
    const EyeDropper = eyeDropperConstructor();
    if (!EyeDropper) {
      useStore.getState().toast("Screen colour picking is not supported in this browser");
      return;
    }
    try {
      const { sRGBHex } = await new EyeDropper().open();
      useStore.getState().checkpoint();
      onPick(sRGBHex);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      useStore.getState().toast(`Couldn't pick a colour: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  return (
    <button type="button" className={`screen-color-picker ${className}`} title="Pick a colour from the screen" aria-label="Pick a colour from the screen" onClick={pick}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m9.2 2.1 4.7 4.7-1.6 1.6-1.1-1.1-5.8 5.8H3.2v-2.2L9 5.1 7.6 3.7zM2.2 13.8h11.6" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
  );
}
