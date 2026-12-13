import type { PaperTextureKind } from "./types";

export interface PaperTexturePreset {
  kind: PaperTextureKind;
  name: string;
  base: string;
  tooth: number;
  scale: number;
  fibers: number;
  speckle: number;
  mottle: number;
  strength: number;
}

export const PAPER_TEXTURES: PaperTexturePreset[] = [
  { kind: "drawing", name: "Drawing paper", base: "#f3efe4", tooth: 0.55, scale: 1, fibers: 0.3, speckle: 0.3, mottle: 0.05, strength: 1.1 },
  { kind: "watercolor", name: "Cold press watercolor", base: "#f7f3ea", tooth: 1.1, scale: 1.8, fibers: 0.2, speckle: 0.1, mottle: 0.04, strength: 1.2 },
  { kind: "kraft", name: "Kraft", base: "#b98f60", tooth: 0.5, scale: 1.2, fibers: 1.1, speckle: 0.9, mottle: 0.12, strength: 1.1 },
  { kind: "parchment", name: "Parchment", base: "#e8d5a8", tooth: 0.35, scale: 2.5, fibers: 0.35, speckle: 0.6, mottle: 0.3, strength: 0.9 },
  { kind: "rice", name: "Rice paper (washi)", base: "#f4f0e4", tooth: 0.18, scale: 1, fibers: 1.5, speckle: 0.15, mottle: 0.08, strength: 0.8 },
  { kind: "newsprint", name: "Newsprint", base: "#d8d2c0", tooth: 0.5, scale: 1.4, fibers: 0.8, speckle: 1.2, mottle: 0.22, strength: 1 },
  { kind: "blueprint", name: "Blueprint", base: "#2d5b9c", tooth: 0.3, scale: 1, fibers: 0.4, speckle: 0.2, mottle: 0.1, strength: 1.2 },
  { kind: "charcoal", name: "Charcoal paper", base: "#3a3835", tooth: 1, scale: 1.3, fibers: 0.5, speckle: 0.3, mottle: 0.12, strength: 1.4 },
];
