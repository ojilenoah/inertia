import { uid } from "@moshion/engine";
import { getBrand, setBrand, type BrandFont } from "./brand";
import { loadFontBlob, saveFontBlob } from "./media";

const MIME: Record<string, string> = {
  otf: "font/otf",
  ttf: "font/ttf",
  woff: "font/woff",
  woff2: "font/woff2",
};
const loaded = new Map<string, Promise<void>>();

export function pickFontFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".otf,.ttf,.woff,.woff2";
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null), { once: true });
    input.addEventListener("cancel", () => resolve(null), { once: true });
    input.click();
  });
}

export async function loadBrandFont(font: BrandFont): Promise<void> {
  const cached = loaded.get(font.id);
  if (cached) return cached;
  const task = (async () => {
    const blob = await loadFontBlob(font.id, font.mime);
    if (!blob) throw new Error(`Font file for "${font.name}" could not be found.`);
    const url = URL.createObjectURL(blob);
    try {
      const face = new FontFace(font.family, `url("${url}")`);
      await face.load();
      document.fonts.add(face);
    } finally {
      URL.revokeObjectURL(url);
    }
  })();
  loaded.set(font.id, task);
  try {
    await task;
  } catch (error) {
    loaded.delete(font.id);
    throw error;
  }
}

export async function loadBrandFonts(): Promise<void> {
  await Promise.all((getBrand().customFonts ?? []).map(loadBrandFont));
}

export async function importBrandFont(file: File): Promise<BrandFont> {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  const mime = MIME[extension];
  if (!mime) throw new Error("Choose a TTF, OTF, WOFF or WOFF2 font file.");
  if (!file.size) throw new Error("The font file is empty.");

  const id = uid("font");
  const name = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").replace(/[^a-zA-Z0-9 ]/g, "").trim() || "Custom font";
  const font: BrandFont = { id, family: `Moshion Custom ${id}`, name, mime };
  await saveFontBlob(id, file.slice(0, file.size, mime));
  await loadBrandFont(font);
  setBrand((brand) => { (brand.customFonts ??= []).push(font); });
  return font;
}
