import type { Background, BgKind, Project, Seconds } from "./types";

export const BG_PRESETS: { name: string; kind: Exclude<BgKind, "solid" | "video" | "paper">; colors: string[]; angle?: number; speed?: number }[] = [
  { name: "Sunset drift", kind: "mesh", colors: ["#1b1b3a", "#ff7a59", "#ffb36b", "#7b4dff"] },
  { name: "Sunset", kind: "mesh", colors: ["#ff5f6d", "#ffc371", "#7b2ff7", "#1a0b3b", "#f9d423"] },
  { name: "Ocean", kind: "mesh", colors: ["#0f2027", "#2c5364", "#00c9ff", "#92fe9d", "#0a1f44"] },
  { name: "Neon", kind: "mesh", colors: ["#ff0080", "#7928ca", "#00dfd8", "#0a0a23", "#ff4d4d"] },
  { name: "Mono luxe", kind: "mesh", colors: ["#0b0b0e", "#2b2b33", "#8c8c99", "#e8e8ef", "#4a4a55"] },
  { name: "Forest", kind: "mesh", colors: ["#0b2e1f", "#1f6f4a", "#a8e063", "#f6f1c7", "#143d2b"] },
  { name: "Peach palette", kind: "mesh", colors: ["#ffd6a5", "#ff9a8b", "#ff6a88", "#c471ed", "#fff1e6"] },
  { name: "Aurora", kind: "aurora", colors: ["#0b0f2b", "#21d4a7", "#7b4dff", "#1fb6ff"] },
  { name: "Lava", kind: "mesh", colors: ["#1f1c2c", "#ff512f", "#dd2476", "#ffb347"] },
  { name: "Citrus", kind: "mesh", colors: ["#fff1c9", "#f9d423", "#ff4e50", "#f4c400"] },
  { name: "Candy spin", kind: "conic", colors: ["#ff6ec4", "#7873f5", "#4adede", "#ff6ec4"], speed: 0.6 },
  { name: "Peach gradient", kind: "linear", colors: ["#ffecd2", "#fcb69f"], angle: 135, speed: 0.4 },
  { name: "Lilac", kind: "linear", colors: ["#a18cd1", "#fbc2eb"], angle: 160, speed: 0.4 },
  { name: "Mint", kind: "linear", colors: ["#d4fc79", "#96e6a1"], angle: 120, speed: 0.4 },
  { name: "Deep night", kind: "radial", colors: ["#434343", "#000000"], speed: 0.5 },
  { name: "Spotlight", kind: "radial", colors: ["#fff6e5", "#d9c7a6"], speed: 0.6 },
];

export function activeBackground(project: Project, t: Seconds): Background | undefined {
  return project.backgrounds?.find((b) => t >= b.start && t < b.end);
}

/** CSS for a background at time t. Everything is a pure function of t, so renders match playback. */
export function backgroundCSS(bg: Background, t: Seconds): { background: string; filter?: string } {
  const c = bg.colors.length ? bg.colors : ["#000"];
  const sp = bg.speed;
  let background: string;
  let filter: string | undefined;
  switch (bg.kind) {
    case "video": // the video itself is drawn on top; this colour shows until it loads
    case "solid":
    case "paper": // Older saved projects keep this kind; render only its base colour.
      background = c[0];
      break;
    case "linear":
      background = `linear-gradient(${bg.angle + Math.sin(t * sp * 0.8) * 25}deg, ${c.join(", ")})`;
      break;
    case "radial": {
      const x = 50 + Math.sin(t * sp * 0.7) * 22, y = 45 + Math.cos(t * sp * 0.55) * 18;
      background = `radial-gradient(circle at ${x}% ${y}%, ${c.join(", ")})`;
      break;
    }
    case "conic":
      background = `conic-gradient(from ${bg.angle + t * sp * 40}deg at 50% 50%, ${c.join(", ")})`;
      break;
    case "mesh":
    case "aurora":
    case "liquid":
    case "lava": {
      const blobs = c.slice(1).map((col, i) => {
        const x = 50 + 38 * Math.sin(t * sp * 0.45 + i * 2.1), y = 50 + 38 * Math.cos(t * sp * 0.38 + i * 1.7);
        const shape = bg.kind === "aurora" ? "ellipse 90% 40%" : bg.kind === "liquid" ? "ellipse 68% 55%" : "circle";
        const edge = bg.kind === "lava" ? "46%" : "58%";
        return `radial-gradient(${shape} at ${x.toFixed(1)}% ${y.toFixed(1)}%, ${col} 0%, transparent ${edge})`;
      });
      background = [...blobs, c[0]].join(", ");
      filter = bg.kind === "aurora" ? "blur(30px) saturate(1.3)" : bg.kind === "lava" ? "saturate(1.35) contrast(1.12)" : "saturate(1.15)";
      break;
    }
    case "silk":
      background = `radial-gradient(ellipse at ${50 + Math.sin(t * sp * 0.3) * 18}% ${45 + Math.cos(t * sp * 0.25) * 15}%, ${c[1] ?? c[0]} 0%, transparent 58%), linear-gradient(${bg.angle + Math.sin(t * sp * 0.25) * 22}deg, ${c.join(", ")})`;
      filter = "saturate(1.1)";
      break;
    case "prism":
      background = `conic-gradient(from ${bg.angle + t * sp * 32}deg at 50% 50%, ${c.join(", ")})`;
      filter = "saturate(1.3)";
      break;
    case "bokeh": {
      const bubbles = c.slice(1).map((col, i) => {
        const x = 12 + (i * 37 + 20 * Math.sin(t * sp * 0.2 + i)) % 76;
        const y = 16 + (i * 29 + 18 * Math.cos(t * sp * 0.17 + i * 1.6)) % 68;
        const size = 8 + (i % 3) * 5;
        return `radial-gradient(circle ${size}% at ${x.toFixed(1)}% ${y.toFixed(1)}%, ${col}aa 0%, ${col}33 55%, transparent 100%)`;
      });
      background = [...bubbles, c[0]].join(", ");
      filter = "blur(2px) saturate(1.2)";
      break;
    }
  }
  return { background, filter };
}

/** Where in a background video we are at time t (it loops unless told to play once). */
export function bgVideoTime(bg: Background, t: Seconds, dur = bg.mediaDur ?? 0): Seconds {
  const local = Math.max(0, t - bg.start);
  if (!dur) return local;
  return bg.once ? Math.min(local, dur - 0.001) : local % dur;
}

/** Cut the background clip under `t` in two. */
export function splitBackground(project: Project, t: Seconds, newId: string): boolean {
  const b = activeBackground(project, t);
  if (!b || t <= b.start + 0.02 || t >= b.end - 0.02) return false;
  project.backgrounds!.push({ ...b, colors: [...b.colors], id: newId, start: t });
  b.end = t;
  return true;
}
