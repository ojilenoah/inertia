import type { Item, Keyframe, Look, Seconds } from "./types";
import { NO_LOOK } from "./types";
import { easeFn, smoothValue } from "./easing";
import type { ShapeSpec } from "./shapes";
import { bentoAt } from "./bento";

/*
 * Keyframes for an item's look (blur, glow, shadow, depth) and its text.
 * They work like position keys: until an item has a keyframe, changes apply to the whole item;
 * after that, a change goes into the keyframe at the playhead.
 */

export type LookKey = keyof Look;
export const LOOK_KEYS: LookKey[] = ["extrude", "shadow", "blur", "glow", "draw", "drawStart"];
export interface TextKey { t: Seconds; text: string; edit?: { start: number; end: number; insertedEnd: number } }

function sample(keys: Keyframe[] | undefined, t: Seconds, fallback: number) {
  if (!keys?.length) return fallback;
  if (t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  let i = 0;
  while (i < keys.length - 2 && t >= keys[i + 1].t) i++;
  const a = keys[i], b = keys[i + 1];
  if (a.ease === "smooth") return smoothValue(keys, i, t);
  return a.v + (b.v - a.v) * easeFn(a.ease)((t - a.t) / (b.t - a.t || 1e-9));
}

/** The item's look at item-local time `local`. */
export function lookAt(item: Item, local: Seconds): Look {
  const base = { ...NO_LOOK, ...item.look };
  if (!item.lookKeys) return base;
  const out = { ...base };
  for (const k of LOOK_KEYS) out[k] = sample(item.lookKeys[k], local, base[k]);
  return out;
}

/* ---------------- text that changes over time ---------------- */
/**
 * One letter while the text changes. `f`: how present it is (0..1). The rest is how it's drawn right now:
 * op opacity, w share of its width in the line, dy shift (em, down is +), sc size, sy extra vertical squash
 * (flips), blur (em). `ch` can be a stand-in letter for a moment (scramble).
 */
export interface MorphChar { ch: string; f: number; kind: "keep" | "del" | "add"; op?: number; w?: number; dy?: number; sc?: number; sy?: number; blur?: number }

/** The ways text can change between two text keyframes. */
export type TextMorphKind = "fade" | "blur" | "smooth" | "slide" | "wave" | "drop" | "flip" | "pop" | "scramble" | "retype";
export const TEXT_MORPHS: [TextMorphKind, string, string][] = [
  ["fade", "Fade", "Replaced letters fade out and new letters fade in while the text reflows"],
  ["blur", "Blur", "Old letters blur away while new ones come into focus"],
];

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const easeIO = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const backOut = (x: number) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
const GLYPHS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghkmnpqrstuvwxyz0123456789#%&@$";
const glyph = (i: number, frame: number) => GLYPHS[Math.floor(Math.abs(Math.sin((i + 1) * 78.233 + frame * 12.9898) * 43758.5453) % GLYPHS.length)];

/**
 * Characters of `from` → `to` lined up (longest common subsequence: letters both share stay put), each with how
 * it looks at progress `u` (0..1, not eased) for the chosen kind of change.
 */
export function morphChars(from: string, to: string, u: number, kind: TextMorphKind = "smooth"): MorphChar[] {
  const a = [...from], b = [...to];
  const n = a.length, m = b.length;
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: MorphChar[] = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { out.push({ ch: a[i], f: 1, kind: "keep" }); i++; j++; }
    // where both work, the old letter leaves before the new one comes (reads better, and retypes naturally)
    else if (i < n && (j >= m || L[i + 1][j] >= L[i][j + 1])) { out.push({ ch: a[i], f: 1, kind: "del" }); i++; }
    else { out.push({ ch: b[j], f: 0, kind: "add" }); j++; }
  }
  const changed = out.filter((c) => c.kind !== "keep");
  const N = changed.length, D = changed.filter((c) => c.kind === "del").length, A = N - D;
  const frame = Math.floor(u * 40);
  let ci = 0, di = 0, ai = 0;
  // retype: deleting takes the first part, typing the rest
  const split = D && A ? 0.45 : D ? 1 : 0;
  for (const c of out) {
    if (c.kind === "keep") continue;
    const del = c.kind === "del", idx = ci++;
    // each letter's own progress: all together, or one after another (wave)
    const p = kind === "wave" ? clamp01((u - (idx / Math.max(1, N)) * 0.55) / 0.45) : u;
    const e = easeIO(p), pres = del ? 1 - e : e; // how present it is
    c.f = pres;
    switch (kind) {
      case "fade":
        Object.assign(c, { op: pres });
        break;
      case "blur":
        Object.assign(c, { op: pres, blur: (1 - pres) * 0.35 });
        break;
      case "slide": case "wave": {
        const dist = kind === "wave" ? 0.55 : 0.7;
        Object.assign(c, { op: pres, w: pres, dy: (1 - pres) * (del ? -dist : dist) });
        break;
      }
      case "drop":
        if (del) Object.assign(c, { op: pres, w: pres, dy: (1 - pres) * 0.9 });
        else { const bo = backOut(clamp01(p)); Object.assign(c, { op: clamp01(p * 2.5), w: e, dy: -(1 - bo) * 0.9 }); }
        break;
      case "flip": {
        // the old letter folds shut in the first half, the new one opens in the second
        const sy = del ? clamp01(1 - 2 * e) : clamp01(2 * e - 1);
        Object.assign(c, { op: sy > 0.001 ? 1 : 0, w: pres, sy, dy: (1 - sy) * (del ? 0.04 : -0.04) });
        break;
      }
      case "pop":
        if (del) Object.assign(c, { op: pres, w: pres, sc: 0.3 + 0.7 * pres });
        else Object.assign(c, { op: clamp01(p * 3), w: e, sc: Math.max(0, backOut(clamp01(p))) });
        break;
      case "scramble": {
        const settled = del ? false : p >= 0.8;
        if (!settled && pres > 0.02) c.ch = /\s/.test(c.ch) ? c.ch : glyph(idx, frame);
        Object.assign(c, { op: del ? clamp01(pres * 1.4) : clamp01(p * 3), w: pres });
        break;
      }
      case "retype": {
        // deletes from the last changed letter back, then types the new ones in order
        let on: boolean;
        if (del) { const k = di++; on = u < split * ((D - k) / D); }
        else { const k = ai++; on = u >= split + (1 - split) * ((k + 0.5) / A); }
        c.f = on ? 1 : 0;
        Object.assign(c, { op: on ? 1 : 0, w: on ? 1 : 0 });
        break;
      }
      default:
        Object.assign(c, { op: pres });
    }
  }
  return out;
}

function morphReplacement(from: string, to: string, u: number, kind: TextMorphKind, edit: TextKey["edit"]): MorphChar[] {
  const valid = edit && edit.start >= 0 && edit.end >= edit.start && edit.end <= from.length && edit.insertedEnd >= edit.start && edit.insertedEnd <= to.length
    && from.slice(0, edit.start) === to.slice(0, edit.start) && from.slice(edit.end) === to.slice(edit.insertedEnd);
  const bounds = valid ? edit : textEditBounds(from, to);
  const keep = (text: string) => [...text].map((ch): MorphChar => ({ ch, f: 1, kind: "keep" }));
  const removed = from.slice(bounds.start, bounds.end), added = to.slice(bounds.start, bounds.insertedEnd);
  return [
    ...keep(from.slice(0, bounds.start)),
    ...morphChars(removed, "", u, kind),
    ...morphChars("", added, u, kind),
    ...keep(from.slice(bounds.end)),
  ];
}

/** The text at item-local time: a plain string, or a morph between two text keyframes. */
/** The text at item-local time; while it changes between two text keyframes, its letters (`morph`), the two texts and how far along (0..1). */
export function textAt(item: Item, local: Seconds): { text: string; morph?: MorphChar[]; from?: string; to?: string; u?: number } {
  const ks = item.textKeys;
  if (!ks?.length) return { text: item.text ?? "" };
  if (local <= ks[0].t) return { text: ks[0].text };
  const last = ks[ks.length - 1];
  if (local >= last.t) return { text: last.text };
  let i = 0;
  while (i < ks.length - 2 && local >= ks[i + 1].t) i++;
  const a = ks[i], b = ks[i + 1];
  if (a.text === b.text) return { text: a.text };
  const u = (local - a.t) / (b.t - a.t || 1e-9);
  if (u <= 0) return { text: a.text };
  if (u >= 1) return { text: b.text };
  const edit = b.edit ?? textEditBounds(a.text, b.text);
  const morph = morphReplacement(a.text, b.text, u, item.textMorph === "blur" ? "blur" : "fade", edit);
  return { text: u < 0.5 ? a.text : b.text, morph, from: a.text, to: b.text, u };
}

/* ---------------- editing with the keyframe rule ---------------- */
const EPS = 1e-4;
type TextEditRange = { start: number; end: number };

function textEditBounds(before: string, after: string, selection?: TextEditRange, previousEdit?: TextKey["edit"]) {
  const fromPreviousEdit = (previous: NonNullable<TextKey["edit"]>) => {
    const insertedEnd = after.length - (before.length - previous.insertedEnd);
    return insertedEnd >= previous.start && before.slice(0, previous.start) === after.slice(0, previous.start)
      && before.slice(previous.insertedEnd) === after.slice(insertedEnd)
      ? { ...previous, insertedEnd }
      : null;
  };
  if (previousEdit && selection?.start === previousEdit.start && selection.end === previousEdit.end) {
    const extended = fromPreviousEdit(previousEdit);
    if (extended) return extended;
  }
  if (selection && selection.start >= 0 && selection.end >= selection.start && selection.end <= before.length) {
    const insertedEnd = after.length - (before.length - selection.end);
    if (insertedEnd >= selection.start && before.slice(0, selection.start) === after.slice(0, selection.start)
      && before.slice(selection.end) === after.slice(insertedEnd)) {
      return { start: selection.start, end: selection.end, insertedEnd };
    }
  }
  if (previousEdit) {
    const extended = fromPreviousEdit(previousEdit);
    if (extended) return extended;
  }
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = before.length, insertedEnd = after.length;
  while (end > start && insertedEnd > start && before[end - 1] === after[insertedEnd - 1]) { end--; insertedEnd--; }
  return { start, end, insertedEnd };
}

function remapTextRanges(item: Item, before: string, after: string, selection?: TextEditRange) {
  if (!item.textRanges?.length || before === after) return;
  const { start, end, insertedEnd } = textEditBounds(before, after, selection);
  const insertedLength = insertedEnd - start, delta = insertedLength - (end - start);
  for (const range of item.textRanges) {
    const rangeStart = range.start, rangeEnd = range.end;
    if (end === start) {
      if (rangeStart < start && rangeEnd >= start) range.end += insertedLength;
      else if (rangeStart >= start) { range.start += insertedLength; range.end += insertedLength; }
      continue;
    }
    if (rangeEnd <= start) continue;
    if (rangeStart >= end && end > start) {
      range.start += delta;
      range.end += delta;
      continue;
    }
    if (rangeStart >= start && rangeEnd <= end) {
      if (rangeStart === start) { range.start = start; range.end = insertedEnd; }
      else { range.start = start; range.end = start; }
      continue;
    }
    if (rangeStart <= start && rangeEnd > start) {
      range.end = Math.max(insertedEnd, rangeEnd > end ? rangeEnd + delta : start);
      continue;
    }
    if (rangeStart < end && rangeEnd > end) {
      range.start = insertedEnd;
      range.end += delta;
      continue;
    }
    range.start = start;
    range.end = start;
  }
  item.textRanges = item.textRanges.filter((range) => range.start < range.end);
  if (!item.textRanges.length) delete item.textRanges;
}

/** All keyframe times of an item (position/rotation/…, look and text). */
export function allKeyTimes(item: Item): number[] {
  const s = new Set<number>();
  const add = (t: number) => s.add(Math.round(t * 1e4) / 1e4);
  for (const ks of Object.values(item.keys)) ks?.forEach((k) => add(k.t));
  for (const ks of Object.values(item.lookKeys ?? {})) ks?.forEach((k) => add(k.t));
  item.textKeys?.forEach((k) => add(k.t));
  item.shapeKeys?.forEach((k) => add(k.t));
  item.bentoKeys?.forEach((k) => add(k.t));
  for (const ks of Object.values(item.numKeys ?? {})) ks?.forEach((k) => add(k.t));
  for (const ks of Object.values(item.colorKeys ?? {})) ks?.forEach((k) => add(k.t));
  item.textRanges?.forEach((rg) => {
    rg.keys?.forEach((k) => add(k.t)); rg.fontKeys?.forEach((k) => add(k.t));
    rg.fontSizeKeys?.forEach((k) => add(k.t)); rg.letterSpacingKeys?.forEach((k) => add(k.t));
    rg.wordSpacingKeys?.forEach((k) => add(k.t)); rg.lineHeightKeys?.forEach((k) => add(k.t));
    rg.opacityKeys?.forEach((k) => add(k.t)); rg.blurKeys?.forEach((k) => add(k.t));
    rg.textCaseKeys?.forEach((k) => add(k.t)); rg.underlineKeys?.forEach((k) => add(k.t));
    rg.fontWeightKeys?.forEach((k) => add(k.t)); rg.italicKeys?.forEach((k) => add(k.t));
  });
  item.fx?.forEach((f) => f.keys?.forEach((k) => add(k.t)));
  item.layerKeys?.forEach((k) => add(k.t));
  return [...s].sort((a, b) => a - b);
}

function snapLocal(item: Item, t: Seconds, snapS: number) {
  let local = Math.min(Math.max(t - item.start, 0), item.end - item.start);
  let best: number | null = null, bd = snapS;
  for (const k of allKeyTimes(item)) { const d = Math.abs(k - local); if (d <= bd) { bd = d; best = k; } }
  if (best != null) local = best;
  return local;
}

/** Change a look value (no keyframes: the whole item; otherwise the keyframe at the playhead). */
export function setLook(item: Item, k: LookKey, t: Seconds, v: number, snapS = 0.02) {
  const times = allKeyTimes(item);
  if (!times.length) { item.look = { ...NO_LOOK, ...item.look, [k]: v }; return; }
  const local = snapLocal(item, t, snapS);
  const lk = (item.lookKeys ??= {});
  if (!lk[k]?.length) { const old = { ...NO_LOOK, ...item.look }[k]; lk[k] = times.filter((x) => Math.abs(x - local) >= EPS).map((x) => ({ t: x, v: old, ease: "ease" as const })); }
  const ks = lk[k]!;
  const hit = ks.find((q) => Math.abs(q.t - local) < EPS);
  if (hit) hit.v = v; else { ks.push({ t: local, v, ease: "ease" }); ks.sort((a, b) => a.t - b.t); }
}

/** Change the text (no keyframes: everywhere; otherwise at the keyframe under the playhead, morphing between keyframes). */
export function setText(item: Item, t: Seconds, text: string, snapS = 0.02, selection?: TextEditRange) {
  const times = allKeyTimes(item);
  const local = times.length ? snapLocal(item, t, snapS) : t - item.start;
  const previousText = textAt(item, local).text;
  const originalKey = item.textKeys?.find((q) => Math.abs(q.t - local) < EPS);
  const edit = previousText === text ? undefined : textEditBounds(previousText, text, selection, originalKey?.edit);
  remapTextRanges(item, previousText, text, selection);
  if (!times.length) { item.text = text; return; }
  if (!item.textKeys?.length) item.textKeys = times.filter((x) => Math.abs(x - local) >= EPS).map((x) => ({ t: x, text: item.text ?? "" }));
  const ks = item.textKeys;
  const hit = ks.find((q) => Math.abs(q.t - local) < EPS);
  if (hit) { hit.text = text; if (edit) hit.edit = edit; else delete hit.edit; }
  else { ks.push({ t: local, text, ...(edit ? { edit } : {}) }); ks.sort((a, b) => a.t - b.t); }
}

/** Add a look/text keyframe at `local` (for "add keyframe") holding the current values, when those are animated. */
/** The item's layer at its local time (held from one keyframe to the next). */
export function layerAt(item: Item, local: Seconds): number {
  const ks = item.layerKeys;
  if (!ks?.length) return item.layer ?? 0;
  let v = ks[0].v;
  for (const k of ks) { if (k.t <= local + 1e-4) v = k.v; else break; }
  return v;
}
/** Set the layer from the keyframe at `local` on (the first time, every keyframe gets the current layer). */
export function setLayerKey(item: Item, local: Seconds, v: number) {
  if (!item.layerKeys?.length) item.layerKeys = allKeyTimes(item).map((t) => ({ t, v: item.layer ?? 0 }));
  const hit = item.layerKeys.find((k) => Math.abs(k.t - local) < 1e-3);
  if (hit) hit.v = v; else { item.layerKeys.push({ t: local, v }); item.layerKeys.sort((a, b) => a.t - b.t); }
}

export function keyLookAndText(item: Item, local: Seconds) {
  if (item.layerKeys?.length && !item.layerKeys.some((q) => Math.abs(q.t - local) < EPS)) { item.layerKeys.push({ t: local, v: layerAt(item, local) }); item.layerKeys.sort((a, b) => a.t - b.t); }
  if (item.lookKeys) {
    const cur = lookAt(item, local);
    for (const k of LOOK_KEYS) {
      const ks = item.lookKeys[k]; if (!ks?.length) continue;
      if (!ks.some((q) => Math.abs(q.t - local) < EPS)) { ks.push({ t: local, v: cur[k], ease: "ease" }); ks.sort((a, b) => a.t - b.t); }
    }
  }
  if (item.shapeKeys?.length && !item.shapeKeys.some((q) => Math.abs(q.t - local) < EPS)) {
    item.shapeKeys.push({ t: local, spec: JSON.parse(JSON.stringify(shapeAt(item, local).spec)) }); item.shapeKeys.sort((a, b) => a.t - b.t);
  }
  if (item.kind === "bento") {
    const times = allKeyTimes(item);
    if (!item.bentoKeys?.length) {
      item.bentoKeys = times.map((t) => ({ t, spec: JSON.parse(JSON.stringify(bentoAt(item, t))) }));
    } else if (!item.bentoKeys.some((q) => Math.abs(q.t - local) < EPS)) {
      item.bentoKeys.push({ t: local, spec: JSON.parse(JSON.stringify(bentoAt(item, local))) }); item.bentoKeys.sort((a, b) => a.t - b.t);
    }
  }
  for (const [k, ks] of Object.entries(item.numKeys ?? {}) as [NumKey, Keyframe[]][]) if (ks.length && !ks.some((q) => Math.abs(q.t - local) < EPS)) { ks.push({ t: local, v: numAt(item, k, local), ease: "ease" }); ks.sort((a, b) => a.t - b.t); }
  for (const [k, ks] of Object.entries(item.colorKeys ?? {}) as [ColorKey, { t: number; v: string }[]][]) if (ks.length && !ks.some((q) => Math.abs(q.t - local) < EPS)) { ks.push({ t: local, v: colorAt(item, k, local) }); ks.sort((a, b) => a.t - b.t); }
  for (const rg of item.textRanges ?? []) {
    if (rg.keys?.length && !rg.keys.some((q) => Math.abs(q.t - local) < EPS)) { rg.keys.push({ t: local, v: rangeColorAt(rg, local, item.color ?? "#111111") }); rg.keys.sort((a, b) => a.t - b.t); }
    if (rg.fontKeys?.length && !rg.fontKeys.some((q) => Math.abs(q.t - local) < EPS)) { rg.fontKeys.push({ t: local, v: rangeFontAt(rg, local, item.fontFamily ?? "Geist") }); rg.fontKeys.sort((a, b) => a.t - b.t); }
    if (rg.fontSizeKeys?.length && !rg.fontSizeKeys.some((q) => Math.abs(q.t - local) < EPS)) { rg.fontSizeKeys.push({ t: local, v: rangeFontSizeAt(rg, local, item.fontSize ?? 100), ease: "ease" }); rg.fontSizeKeys.sort((a, b) => a.t - b.t); }
    if (rg.letterSpacingKeys?.length && !rg.letterSpacingKeys.some((q) => Math.abs(q.t - local) < EPS)) { rg.letterSpacingKeys.push({ t: local, v: rangeLetterSpacingAt(rg, local, item.letterSpacing ?? -0.04), ease: "ease" }); rg.letterSpacingKeys.sort((a, b) => a.t - b.t); }
    if (rg.wordSpacingKeys?.length && !rg.wordSpacingKeys.some((q) => Math.abs(q.t - local) < EPS)) { rg.wordSpacingKeys.push({ t: local, v: rangeWordSpacingAt(rg, local, item.wordSpacing ?? 0), ease: "ease" }); rg.wordSpacingKeys.sort((a, b) => a.t - b.t); }
    if (rg.lineHeightKeys?.length && !rg.lineHeightKeys.some((q) => Math.abs(q.t - local) < EPS)) { rg.lineHeightKeys.push({ t: local, v: rangeLineHeightAt(rg, local, item.lineHeight ?? 0.9), ease: "ease" }); rg.lineHeightKeys.sort((a, b) => a.t - b.t); }
    if (rg.opacityKeys?.length && !rg.opacityKeys.some((q) => Math.abs(q.t - local) < EPS)) { rg.opacityKeys.push({ t: local, v: rangeOpacityAt(rg, local), ease: "ease" }); rg.opacityKeys.sort((a, b) => a.t - b.t); }
    if (rg.blurKeys?.length && !rg.blurKeys.some((q) => Math.abs(q.t - local) < EPS)) { rg.blurKeys.push({ t: local, v: rangeBlurAt(rg, local), ease: "ease" }); rg.blurKeys.sort((a, b) => a.t - b.t); }
    if (rg.textCaseKeys?.length && !rg.textCaseKeys.some((q) => Math.abs(q.t - local) < EPS)) { rg.textCaseKeys.push({ t: local, v: rangeTextCaseAt(rg, local, item.textCase ?? "none") }); rg.textCaseKeys.sort((a, b) => a.t - b.t); }
    if (rg.underlineKeys?.length && !rg.underlineKeys.some((q) => Math.abs(q.t - local) < EPS)) { rg.underlineKeys.push({ t: local, v: rangeUnderlineAt(rg, local, item.underline ?? false) }); rg.underlineKeys.sort((a, b) => a.t - b.t); }
    if (rg.fontWeightKeys?.length && !rg.fontWeightKeys.some((q) => Math.abs(q.t - local) < EPS)) { rg.fontWeightKeys.push({ t: local, v: rangeWeightAt(rg, local, item.fontWeight ?? 800), ease: "ease" }); rg.fontWeightKeys.sort((a, b) => a.t - b.t); }
    if (rg.italicKeys?.length && !rg.italicKeys.some((q) => Math.abs(q.t - local) < EPS)) { rg.italicKeys.push({ t: local, v: rangeItalicAt(rg, local, item.italic ?? false) }); rg.italicKeys.sort((a, b) => a.t - b.t); }
  }
  if (item.textKeys?.length && !item.textKeys.some((q) => Math.abs(q.t - local) < EPS)) {
    item.textKeys.push({ t: local, text: textAt(item, local).text }); item.textKeys.sort((a, b) => a.t - b.t);
  }
}

/** Remove look/text keyframes at `local`; when the last one goes, its value stays as the item's value. */
export function removeLookAndTextKeys(item: Item, local: Seconds) {
  if (item.layerKeys) {
    const i = item.layerKeys.findIndex((q) => Math.abs(q.t - local) < 1e-3);
    if (i >= 0) { const [g] = item.layerKeys.splice(i, 1); if (!item.layerKeys.length) { item.layer = g.v; delete item.layerKeys; } }
  }
  for (const f of item.fx ?? []) {
    if (!f.keys) continue; const i = f.keys.findIndex((q) => Math.abs(q.t - local) < 1e-3); if (i < 0) continue;
    const [g] = f.keys.splice(i, 1); if (!f.keys.length) { f.amount = g.v; delete f.keys; }
  }
  for (const [k, ks] of Object.entries(item.numKeys ?? {}) as [NumKey, Keyframe[]][]) {
    const i = ks.findIndex((q) => Math.abs(q.t - local) < 1e-3); if (i < 0) continue;
    const [g] = ks.splice(i, 1); if (!ks.length) { (item as unknown as Record<string, number>)[k] = g.v; delete item.numKeys![k]; }
  }
  for (const [k, ks] of Object.entries(item.colorKeys ?? {}) as [ColorKey, { t: number; v: string }[]][]) {
    const i = ks.findIndex((q) => Math.abs(q.t - local) < 1e-3); if (i < 0) continue;
    const [g] = ks.splice(i, 1); if (!ks.length) { setBaseColor(item, k, g.v); delete item.colorKeys![k]; }
  }
  for (const rg of item.textRanges ?? []) {
    if (rg.keys) {
      const i = rg.keys.findIndex((q) => Math.abs(q.t - local) < 1e-3);
      if (i >= 0) { const [g] = rg.keys.splice(i, 1); if (!rg.keys.length) { rg.color = g.v; delete rg.keys; } }
    }
    if (rg.fontKeys) {
      const i = rg.fontKeys.findIndex((q) => Math.abs(q.t - local) < 1e-3);
      if (i >= 0) { const [g] = rg.fontKeys.splice(i, 1); if (!rg.fontKeys.length) { rg.fontFamily = g.v; delete rg.fontKeys; } }
    }
    if (rg.fontSizeKeys) {
      const i = rg.fontSizeKeys.findIndex((q) => Math.abs(q.t - local) < 1e-3);
      if (i >= 0) { const [g] = rg.fontSizeKeys.splice(i, 1); if (!rg.fontSizeKeys.length) { rg.fontSize = g.v; delete rg.fontSizeKeys; } }
    }
    if (rg.letterSpacingKeys) {
      const i = rg.letterSpacingKeys.findIndex((q) => Math.abs(q.t - local) < 1e-3);
      if (i >= 0) { const [g] = rg.letterSpacingKeys.splice(i, 1); if (!rg.letterSpacingKeys.length) { rg.letterSpacing = g.v; delete rg.letterSpacingKeys; } }
    }
    if (rg.wordSpacingKeys) {
      const i = rg.wordSpacingKeys.findIndex((q) => Math.abs(q.t - local) < 1e-3);
      if (i >= 0) { const [g] = rg.wordSpacingKeys.splice(i, 1); if (!rg.wordSpacingKeys.length) { rg.wordSpacing = g.v; delete rg.wordSpacingKeys; } }
    }
    if (rg.lineHeightKeys) {
      const i = rg.lineHeightKeys.findIndex((q) => Math.abs(q.t - local) < 1e-3);
      if (i >= 0) { const [g] = rg.lineHeightKeys.splice(i, 1); if (!rg.lineHeightKeys.length) { rg.lineHeight = g.v; delete rg.lineHeightKeys; } }
    }
    if (rg.opacityKeys) {
      const i = rg.opacityKeys.findIndex((q) => Math.abs(q.t - local) < 1e-3);
      if (i >= 0) { const [g] = rg.opacityKeys.splice(i, 1); if (!rg.opacityKeys.length) { rg.opacity = g.v; delete rg.opacityKeys; } }
    }
    if (rg.blurKeys) {
      const i = rg.blurKeys.findIndex((q) => Math.abs(q.t - local) < 1e-3);
      if (i >= 0) { const [g] = rg.blurKeys.splice(i, 1); if (!rg.blurKeys.length) { rg.blur = g.v; delete rg.blurKeys; } }
    }
    if (rg.textCaseKeys) {
      const i = rg.textCaseKeys.findIndex((q) => Math.abs(q.t - local) < 1e-3);
      if (i >= 0) { const [g] = rg.textCaseKeys.splice(i, 1); if (!rg.textCaseKeys.length) { rg.textCase = g.v; delete rg.textCaseKeys; } }
    }
    if (rg.underlineKeys) {
      const i = rg.underlineKeys.findIndex((q) => Math.abs(q.t - local) < 1e-3);
      if (i >= 0) { const [g] = rg.underlineKeys.splice(i, 1); if (!rg.underlineKeys.length) { rg.underline = g.v; delete rg.underlineKeys; } }
    }
    if (rg.fontWeightKeys) {
      const i = rg.fontWeightKeys.findIndex((q) => Math.abs(q.t - local) < 1e-3);
      if (i >= 0) { const [g] = rg.fontWeightKeys.splice(i, 1); if (!rg.fontWeightKeys.length) { rg.fontWeight = g.v; delete rg.fontWeightKeys; } }
    }
    if (rg.italicKeys) {
      const i = rg.italicKeys.findIndex((q) => Math.abs(q.t - local) < 1e-3);
      if (i >= 0) { const [g] = rg.italicKeys.splice(i, 1); if (!rg.italicKeys.length) { rg.italic = g.v; delete rg.italicKeys; } }
    }
  }
  if (item.shapeKeys) {
    const i = item.shapeKeys.findIndex((q) => Math.abs(q.t - local) < 1e-3);
    if (i >= 0) { const [gone] = item.shapeKeys.splice(i, 1); if (!item.shapeKeys.length) { item.shape = gone.spec; delete item.shapeKeys; } }
  }
  if (item.bentoKeys) {
    const i = item.bentoKeys.findIndex((q) => Math.abs(q.t - local) < 1e-3);
    if (i >= 0) { const [gone] = item.bentoKeys.splice(i, 1); if (!item.bentoKeys.length) { item.bento = gone.spec; delete item.bentoKeys; } }
  }
  if (item.strokes) item.strokes = item.strokes.filter((s) => Math.abs(s.a - local) >= 1e-3 && Math.abs(s.b - local) >= 1e-3);
  if (item.lookKeys) for (const k of LOOK_KEYS) {
    const ks = item.lookKeys[k]; if (!ks) continue;
    const i = ks.findIndex((q) => Math.abs(q.t - local) < 1e-3);
    if (i < 0) continue;
    const [gone] = ks.splice(i, 1);
    if (!ks.length) { item.look = { ...NO_LOOK, ...item.look, [k]: gone.v }; delete item.lookKeys[k]; }
  }
  if (item.textKeys) {
    const i = item.textKeys.findIndex((q) => Math.abs(q.t - local) < 1e-3);
    if (i >= 0) { const [gone] = item.textKeys.splice(i, 1); if (!item.textKeys.length) { item.text = gone.text; delete item.textKeys; } }
  }
}

/** Move look/text keyframes at time `from` to `to` (dragging a diamond). */
export function moveLookAndTextKeys(item: Item, from: Seconds, to: Seconds) {
  const lists = [item.layerKeys ?? [], ...Object.values(item.numKeys ?? {}), ...Object.values(item.colorKeys ?? {}), ...(item.textRanges ?? []).flatMap((rg) => [rg.keys ?? [], rg.fontKeys ?? [], rg.fontSizeKeys ?? [], rg.letterSpacingKeys ?? [], rg.wordSpacingKeys ?? [], rg.lineHeightKeys ?? [], rg.opacityKeys ?? [], rg.blurKeys ?? [], rg.textCaseKeys ?? [], rg.underlineKeys ?? [], rg.fontWeightKeys ?? [], rg.italicKeys ?? []]), ...(item.fx ?? []).map((f) => f.keys ?? [])].filter(Boolean) as { t: number }[][];
  for (const ks of lists) { const k = ks.find((q) => Math.abs(q.t - from) < 1e-3); if (k && !ks.some((q) => q !== k && Math.abs(q.t - to) < 1e-3)) { k.t = to; ks.sort((a, b) => a.t - b.t); } }
  const sk = item.shapeKeys?.find((q) => Math.abs(q.t - from) < 1e-3);
  if (sk && !item.shapeKeys!.some((q) => q !== sk && Math.abs(q.t - to) < 1e-3)) { sk.t = to; item.shapeKeys!.sort((a, b) => a.t - b.t); }
  const bk = item.bentoKeys?.find((q) => Math.abs(q.t - from) < 1e-3);
  if (bk && !item.bentoKeys!.some((q) => q !== bk && Math.abs(q.t - to) < 1e-3)) { bk.t = to; item.bentoKeys!.sort((a, b) => a.t - b.t); }
  for (const s of item.strokes ?? []) { if (Math.abs(s.a - from) < 1e-3) s.a = to; if (Math.abs(s.b - from) < 1e-3) s.b = to; }
  for (const ks of Object.values(item.lookKeys ?? {})) {
    if (!ks) continue;
    const k = ks.find((q) => Math.abs(q.t - from) < 1e-3);
    if (k && !ks.some((q) => q !== k && Math.abs(q.t - to) < 1e-3)) { k.t = to; ks.sort((a, b) => a.t - b.t); }
  }
  const tk = item.textKeys?.find((q) => Math.abs(q.t - from) < 1e-3);
  if (tk && !item.textKeys!.some((q) => q !== tk && Math.abs(q.t - to) < 1e-3)) { tk.t = to; item.textKeys!.sort((a, b) => a.t - b.t); }
}

/** Shift all look/text keyframes by dt (trimming an item's start keeps them in place in time). */
export function shiftLookAndTextKeys(item: Item, dt: Seconds) {
  item.layerKeys?.forEach((k) => (k.t += dt));
  item.fx?.forEach((f) => f.keys?.forEach((k) => (k.t += dt)));
  for (const ks of Object.values(item.numKeys ?? {})) ks?.forEach((k) => (k.t += dt));
  for (const ks of Object.values(item.colorKeys ?? {})) ks?.forEach((k) => (k.t += dt));
  item.textRanges?.forEach((rg) => {
    rg.keys?.forEach((k) => (k.t += dt)); rg.fontKeys?.forEach((k) => (k.t += dt));
    rg.fontSizeKeys?.forEach((k) => (k.t += dt)); rg.letterSpacingKeys?.forEach((k) => (k.t += dt));
    rg.wordSpacingKeys?.forEach((k) => (k.t += dt)); rg.lineHeightKeys?.forEach((k) => (k.t += dt));
    rg.opacityKeys?.forEach((k) => (k.t += dt)); rg.blurKeys?.forEach((k) => (k.t += dt));
    rg.textCaseKeys?.forEach((k) => (k.t += dt)); rg.underlineKeys?.forEach((k) => (k.t += dt));
    rg.fontWeightKeys?.forEach((k) => (k.t += dt)); rg.italicKeys?.forEach((k) => (k.t += dt));
  });
  item.shapeKeys?.forEach((k) => (k.t += dt));
  item.bentoKeys?.forEach((k) => (k.t += dt));
  for (const s of item.strokes ?? []) { s.a += dt; s.b += dt; }
  for (const ks of Object.values(item.lookKeys ?? {})) ks?.forEach((k) => (k.t += dt));
  item.textKeys?.forEach((k) => (k.t += dt));
}

/* ---------------- shapes that change over time ---------------- */
/** The shape at item-local time: one shape, or two with how far the morph between them has got. */
export function shapeAt(item: Item, local: Seconds): { spec: ShapeSpec; to?: ShapeSpec; p?: number } {
  const ks = item.shapeKeys, base = item.shape ?? { type: "rect" as const };
  if (!ks?.length) return { spec: base };
  if (local <= ks[0].t) return { spec: ks[0].spec };
  const last = ks[ks.length - 1];
  if (local >= last.t) return { spec: last.spec };
  let i = 0;
  while (i < ks.length - 2 && local >= ks[i + 1].t) i++;
  const a = ks[i], b = ks[i + 1];
  if (JSON.stringify(a.spec) === JSON.stringify(b.spec)) return { spec: a.spec };
  const p = easeFn("ease")((local - a.t) / (b.t - a.t || 1e-9));
  return p <= 0 ? { spec: a.spec } : p >= 1 ? { spec: b.spec } : { spec: a.spec, to: b.spec, p };
}
/** Change the shape (no keyframes: the whole item; otherwise at the keyframe under the playhead). */
export function setShape(item: Item, t: Seconds, spec: ShapeSpec, snapS = 0.02) {
  const times = allKeyTimes(item);
  if (!times.length) { item.shape = spec; return; }
  const local = snapLocal(item, t, snapS);
  if (!item.shapeKeys?.length) item.shapeKeys = times.filter((x) => Math.abs(x - local) >= EPS).map((x) => ({ t: x, spec: JSON.parse(JSON.stringify(item.shape ?? spec)) }));
  const ks = item.shapeKeys;
  const hit = ks.find((q) => Math.abs(q.t - local) < EPS);
  if (hit) hit.spec = spec; else { ks.push({ t: local, spec }); ks.sort((a, b) => a.t - b.t); }
}

/* ---------------- numbers and colours that change at keyframes ---------------- */
export type NumKey = "fontSize" | "letterSpacing" | "radius" | "pathOffset" | "pathGap" | "pathTilt" | "hollow" | "turn" | "volume" | import("./pin").PinKey;
export type ColorKey = "color" | "fill" | "stroke";
const NUM_DEFAULT: Record<NumKey, number> = { fontSize: 100, letterSpacing: -0.04, radius: 0, pathOffset: 0, pathGap: 0, pathTilt: 0, hollow: 0, turn: 0, volume: 1,
  pin0x: 0, pin0y: 0, pin1x: 0, pin1y: 0, pin2x: 0, pin2y: 0, pin3x: 0, pin3y: 0 };
const numBase = (item: Item, k: NumKey) => ((item as unknown as Record<string, number | undefined>)[k] ?? NUM_DEFAULT[k]);
export function numAt(item: Item, k: NumKey, local: Seconds): number { return sample(item.numKeys?.[k], local, numBase(item, k)); }

function baseColor(item: Item, k: ColorKey): string { return k === "color" ? item.color ?? "#111111" : k === "fill" ? item.fill : item.stroke?.color ?? "#111111"; }
function setBaseColor(item: Item, k: ColorKey, v: string) {
  if (k === "color") item.color = v; else if (k === "fill") item.fill = v; else item.stroke = { width: item.stroke?.width ?? 0, color: v };
}
function hex3(c: string): [number, number, number] | null {
  const mm = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c);
  return mm ? [parseInt(mm[1], 16), parseInt(mm[2], 16), parseInt(mm[3], 16)] : null;
}
/** Colour between two colour keyframes (hex colours blend; anything else switches halfway). */
function sampleColor(ks: { t: number; v: string }[] | undefined, t: Seconds, fallback: string): string {
  if (!ks?.length) return fallback;
  if (t <= ks[0].t) return ks[0].v;
  const last = ks[ks.length - 1];
  if (t >= last.t) return last.v;
  let i = 0;
  while (i < ks.length - 2 && t >= ks[i + 1].t) i++;
  const a = ks[i], b = ks[i + 1], p = easeFn("ease")((t - a.t) / (b.t - a.t || 1e-9));
  const A = hex3(a.v), B = hex3(b.v);
  if (!A || !B) return p < 0.5 ? a.v : b.v;
  const h = (n: number) => Math.round(n).toString(16).padStart(2, "0");
  return `#${h(A[0] + (B[0] - A[0]) * p)}${h(A[1] + (B[1] - A[1]) * p)}${h(A[2] + (B[2] - A[2]) * p)}`;
}
export function colorAt(item: Item, k: ColorKey, local: Seconds): string { return sampleColor(item.colorKeys?.[k], local, baseColor(item, k)); }
export function rangeColorAt(rg: NonNullable<Item["textRanges"]>[number], local: Seconds, fallback = "#111111"): string { return sampleColor(rg.keys, local, rg.color ?? fallback); }
/** Font family switches halfway between discrete font keyframes. */
export function rangeFontAt(rg: NonNullable<Item["textRanges"]>[number], local: Seconds, fallback = "Geist"): string {
  const ks = rg.fontKeys;
  if (!ks?.length) return rg.fontFamily ?? fallback;
  if (local <= ks[0].t) return ks[0].v;
  const last = ks[ks.length - 1];
  if (local >= last.t) return last.v;
  let i = 0;
  while (i < ks.length - 2 && local >= ks[i + 1].t) i++;
  const a = ks[i], b = ks[i + 1], p = easeFn("ease")((local - a.t) / (b.t - a.t || 1e-9));
  return p < 0.5 ? a.v : b.v;
}
export function rangeFontSizeAt(rg: NonNullable<Item["textRanges"]>[number], local: Seconds, fallback = 100): number {
  return sample(rg.fontSizeKeys, local, rg.fontSize ?? fallback);
}
export function rangeLetterSpacingAt(rg: NonNullable<Item["textRanges"]>[number], local: Seconds, fallback = -0.04): number {
  return sample(rg.letterSpacingKeys, local, rg.letterSpacing ?? fallback);
}
export function rangeWordSpacingAt(rg: NonNullable<Item["textRanges"]>[number], local: Seconds, fallback = 0): number {
  return sample(rg.wordSpacingKeys, local, rg.wordSpacing ?? fallback);
}
export function rangeLineHeightAt(rg: NonNullable<Item["textRanges"]>[number], local: Seconds, fallback = 0.9): number {
  return sample(rg.lineHeightKeys, local, rg.lineHeight ?? fallback);
}
export function rangeOpacityAt(rg: NonNullable<Item["textRanges"]>[number], local: Seconds): number {
  return sample(rg.opacityKeys, local, rg.opacity ?? 1);
}
export function rangeBlurAt(rg: NonNullable<Item["textRanges"]>[number], local: Seconds): number {
  return sample(rg.blurKeys, local, rg.blur ?? 0);
}
export function rangeTextCaseAt(rg: NonNullable<Item["textRanges"]>[number], local: Seconds, fallback: NonNullable<Item["textCase"]> = "none"): NonNullable<Item["textCase"]> {
  const keys = rg.textCaseKeys;
  if (!keys?.length) return rg.textCase ?? fallback;
  let value = keys[0].v;
  for (const key of keys) { if (key.t > local) break; value = key.v; }
  return value;
}
export function rangeUnderlineAt(rg: NonNullable<Item["textRanges"]>[number], local: Seconds, fallback = false): boolean {
  const keys = rg.underlineKeys;
  if (!keys?.length) return rg.underline ?? fallback;
  let value = keys[0].v;
  for (const key of keys) { if (key.t > local) break; value = key.v; }
  return value;
}
/** Weight interpolates between keyframes; italics switch halfway like font family. */
export function rangeWeightAt(rg: NonNullable<Item["textRanges"]>[number], local: Seconds, fallback = 800): number {
  return sample(rg.fontWeightKeys, local, rg.fontWeight ?? fallback);
}
export function rangeItalicAt(rg: NonNullable<Item["textRanges"]>[number], local: Seconds, fallback = false): boolean {
  const ks = rg.italicKeys;
  if (!ks?.length) return rg.italic ?? fallback;
  if (local <= ks[0].t) return ks[0].v;
  const last = ks[ks.length - 1];
  if (local >= last.t) return last.v;
  let i = 0;
  while (i < ks.length - 2 && local >= ks[i + 1].t) i++;
  const a = ks[i], b = ks[i + 1], p = easeFn("ease")((local - a.t) / (b.t - a.t || 1e-9));
  return p < 0.5 ? a.v : b.v;
}

/** Change a number setting with the keyframe rule. */
export function setNum(item: Item, k: NumKey, t: Seconds, v: number, snapS = 0.02) {
  const times = allKeyTimes(item);
  if (!times.length) { (item as unknown as Record<string, number>)[k] = v; return; }
  const local = snapLocal(item, t, snapS), nk = (item.numKeys ??= {});
  if (!nk[k]?.length) { const old = numBase(item, k); nk[k] = times.filter((x) => Math.abs(x - local) >= EPS).map((x) => ({ t: x, v: old, ease: "ease" as const })); }
  const ks = nk[k]!, hit = ks.find((q) => Math.abs(q.t - local) < EPS);
  if (hit) hit.v = v; else { ks.push({ t: local, v, ease: "ease" }); ks.sort((a, b) => a.t - b.t); }
}
/** Change a colour with the keyframe rule. */
export function setColor(item: Item, k: ColorKey, t: Seconds, v: string, snapS = 0.02) {
  const times = allKeyTimes(item);
  if (!times.length) { setBaseColor(item, k, v); return; }
  const local = snapLocal(item, t, snapS), ck = (item.colorKeys ??= {});
  if (!ck[k]?.length) { const old = baseColor(item, k); ck[k] = times.filter((x) => Math.abs(x - local) >= EPS).map((x) => ({ t: x, v: old })); }
  const ks = ck[k]!, hit = ks.find((q) => Math.abs(q.t - local) < EPS);
  if (hit) hit.v = v; else { ks.push({ t: local, v }); ks.sort((a, b) => a.t - b.t); }
}
/** Change one letter range's colour with the keyframe rule. */
export function setRangeColor(item: Item, rangeId: string, t: Seconds, v: string, snapS = 0.02) {
  const rg = item.textRanges?.find((q) => q.id === rangeId);
  if (!rg) return;
  const times = allKeyTimes(item);
  if (!times.length) { rg.color = v; return; }
  const local = snapLocal(item, t, snapS);
  if (!rg.keys?.length) rg.keys = times.filter((x) => Math.abs(x - local) >= EPS).map((x) => ({ t: x, v: rg.color ?? item.color ?? "#111111" }));
  const hit = rg.keys.find((q) => Math.abs(q.t - local) < EPS);
  if (hit) hit.v = v; else { rg.keys.push({ t: local, v }); rg.keys.sort((a, b) => a.t - b.t); }
}
/** Change one letter range's font with the keyframe rule. */
export function setRangeFont(item: Item, rangeId: string, t: Seconds, v: string, snapS = 0.02) {
  const rg = item.textRanges?.find((q) => q.id === rangeId);
  if (!rg) return;
  const times = allKeyTimes(item);
  if (!times.length) { rg.fontFamily = v; return; }
  const local = snapLocal(item, t, snapS);
  if (!rg.fontKeys?.length) rg.fontKeys = times.filter((x) => Math.abs(x - local) >= EPS).map((x) => ({ t: x, v: rg.fontFamily ?? item.fontFamily ?? "Geist" }));
  const hit = rg.fontKeys.find((q) => Math.abs(q.t - local) < EPS);
  if (hit) hit.v = v; else { rg.fontKeys.push({ t: local, v }); rg.fontKeys.sort((a, b) => a.t - b.t); }
}
function setRangeNumber(item: Item, rangeId: string, t: Seconds, v: number,
  field: "fontSize" | "letterSpacing" | "wordSpacing" | "lineHeight" | "opacity" | "blur",
  keyField: "fontSizeKeys" | "letterSpacingKeys" | "wordSpacingKeys" | "lineHeightKeys" | "opacityKeys" | "blurKeys",
  fallback: number, snapS = 0.02) {
  const rg = item.textRanges?.find((q) => q.id === rangeId);
  if (!rg) return;
  const times = allKeyTimes(item);
  if (!times.length) { rg[field] = v; return; }
  const local = snapLocal(item, t, snapS);
  if (!rg[keyField]?.length) rg[keyField] = times.filter((x) => Math.abs(x - local) >= EPS).map((x) => ({ t: x, v: rg[field] ?? fallback, ease: "ease" as const }));
  const ks = rg[keyField]!;
  const hit = ks.find((q) => Math.abs(q.t - local) < EPS);
  if (hit) hit.v = v; else { ks.push({ t: local, v, ease: "ease" }); ks.sort((a, b) => a.t - b.t); }
}
export function setRangeFontSize(item: Item, rangeId: string, t: Seconds, v: number, snapS = 0.02) {
  setRangeNumber(item, rangeId, t, v, "fontSize", "fontSizeKeys", item.fontSize ?? 100, snapS);
}
export function setRangeLetterSpacing(item: Item, rangeId: string, t: Seconds, v: number, snapS = 0.02) {
  setRangeNumber(item, rangeId, t, v, "letterSpacing", "letterSpacingKeys", item.letterSpacing ?? -0.04, snapS);
}
export function setRangeWordSpacing(item: Item, rangeId: string, t: Seconds, v: number, snapS = 0.02) {
  setRangeNumber(item, rangeId, t, v, "wordSpacing", "wordSpacingKeys", item.wordSpacing ?? 0, snapS);
}
export function setRangeLineHeight(item: Item, rangeId: string, t: Seconds, v: number, snapS = 0.02) {
  setRangeNumber(item, rangeId, t, v, "lineHeight", "lineHeightKeys", item.lineHeight ?? 0.9, snapS);
}
export function setRangeOpacity(item: Item, rangeId: string, t: Seconds, v: number, snapS = 0.02) {
  setRangeNumber(item, rangeId, t, v, "opacity", "opacityKeys", 1, snapS);
}
export function setRangeBlur(item: Item, rangeId: string, t: Seconds, v: number, snapS = 0.02) {
  setRangeNumber(item, rangeId, t, v, "blur", "blurKeys", 0, snapS);
}
export function setRangeTextCase(item: Item, rangeId: string, t: Seconds, value: NonNullable<Item["textCase"]>, snapS = 0.02) {
  const rg = item.textRanges?.find((q) => q.id === rangeId);
  if (!rg) return;
  const times = allKeyTimes(item);
  if (!times.length) { rg.textCase = value; return; }
  const local = snapLocal(item, t, snapS);
  if (!rg.textCaseKeys?.length) rg.textCaseKeys = times.filter((x) => Math.abs(x - local) >= EPS).map((x) => ({ t: x, v: rg.textCase ?? item.textCase ?? "none" }));
  const hit = rg.textCaseKeys.find((q) => Math.abs(q.t - local) < EPS);
  if (hit) hit.v = value; else { rg.textCaseKeys.push({ t: local, v: value }); rg.textCaseKeys.sort((a, b) => a.t - b.t); }
}
export function setRangeUnderline(item: Item, rangeId: string, t: Seconds, value: boolean, snapS = 0.02) {
  const rg = item.textRanges?.find((q) => q.id === rangeId);
  if (!rg) return;
  const times = allKeyTimes(item);
  if (!times.length) { rg.underline = value; return; }
  const local = snapLocal(item, t, snapS);
  if (!rg.underlineKeys?.length) rg.underlineKeys = times.filter((x) => Math.abs(x - local) >= EPS).map((x) => ({ t: x, v: rg.underline ?? item.underline ?? false }));
  const hit = rg.underlineKeys.find((q) => Math.abs(q.t - local) < EPS);
  if (hit) hit.v = value; else { rg.underlineKeys.push({ t: local, v: value }); rg.underlineKeys.sort((a, b) => a.t - b.t); }
}
/** Change one letter range's weight with the keyframe rule. */
export function setRangeWeight(item: Item, rangeId: string, t: Seconds, v: number, snapS = 0.02) {
  const rg = item.textRanges?.find((q) => q.id === rangeId);
  if (!rg) return;
  const times = allKeyTimes(item);
  if (!times.length) { rg.fontWeight = v; return; }
  const local = snapLocal(item, t, snapS);
  if (!rg.fontWeightKeys?.length) rg.fontWeightKeys = times.filter((x) => Math.abs(x - local) >= EPS).map((x) => ({ t: x, v: rg.fontWeight ?? item.fontWeight ?? 800, ease: "ease" }));
  const hit = rg.fontWeightKeys.find((q) => Math.abs(q.t - local) < EPS);
  if (hit) hit.v = v; else { rg.fontWeightKeys.push({ t: local, v, ease: "ease" }); rg.fontWeightKeys.sort((a, b) => a.t - b.t); }
}
/** Change one letter range's italic style with the keyframe rule. */
export function setRangeItalic(item: Item, rangeId: string, t: Seconds, v: boolean, snapS = 0.02) {
  const rg = item.textRanges?.find((q) => q.id === rangeId);
  if (!rg) return;
  const times = allKeyTimes(item);
  if (!times.length) { rg.italic = v; return; }
  const local = snapLocal(item, t, snapS);
  if (!rg.italicKeys?.length) rg.italicKeys = times.filter((x) => Math.abs(x - local) >= EPS).map((x) => ({ t: x, v: rg.italic ?? item.italic ?? false }));
  const hit = rg.italicKeys.find((q) => Math.abs(q.t - local) < EPS);
  if (hit) hit.v = v; else { rg.italicKeys.push({ t: local, v }); rg.italicKeys.sort((a, b) => a.t - b.t); }
}
/** Colour of each letter (index into the text) that has its own colour at this moment. */
export function letterColors(item: Item, local: Seconds): Map<number, string> | null {
  if (!item.textRanges?.length) return null;
  const out = new Map<number, string>();
  for (const rg of item.textRanges) {
    if (rg.color === undefined && !rg.keys?.length) continue;
    const c = rangeColorAt(rg, local, item.color ?? "#111111");
    for (let i = rg.start; i < rg.end; i++) out.set(i, c);
  }
  return out;
}
/** Font family of each letter that has a range-specific font. */
export function letterFonts(item: Item, local: Seconds): Map<number, string> | null {
  if (!item.textRanges?.some((rg) => rg.fontFamily !== undefined || rg.fontKeys?.length)) return null;
  const out = new Map<number, string>();
  for (const rg of item.textRanges) {
    if (rg.fontFamily === undefined && !rg.fontKeys?.length) continue;
    const font = rangeFontAt(rg, local, item.fontFamily ?? "Geist");
    for (let i = rg.start; i < rg.end; i++) out.set(i, font);
  }
  return out;
}
export function letterFontSizes(item: Item, local: Seconds): Map<number, number> | null {
  if (!item.textRanges?.some((rg) => rg.fontSize !== undefined || rg.fontSizeKeys?.length)) return null;
  const out = new Map<number, number>();
  for (const rg of item.textRanges) {
    if (rg.fontSize === undefined && !rg.fontSizeKeys?.length) continue;
    const size = rangeFontSizeAt(rg, local, item.fontSize ?? 100);
    for (let i = rg.start; i < rg.end; i++) out.set(i, size);
  }
  return out;
}
export function letterLetterSpacings(item: Item, local: Seconds): Map<number, number> | null {
  if (!item.textRanges?.some((rg) => rg.letterSpacing !== undefined || rg.letterSpacingKeys?.length)) return null;
  const out = new Map<number, number>();
  for (const rg of item.textRanges) {
    if (rg.letterSpacing === undefined && !rg.letterSpacingKeys?.length) continue;
    const spacing = rangeLetterSpacingAt(rg, local, item.letterSpacing ?? -0.04);
    for (let i = rg.start; i < rg.end; i++) out.set(i, spacing);
  }
  return out;
}
export function letterWordSpacings(item: Item, local: Seconds): Map<number, number> | null {
  if (!item.textRanges?.some((rg) => rg.wordSpacing !== undefined || rg.wordSpacingKeys?.length)) return null;
  const out = new Map<number, number>();
  for (const rg of item.textRanges) {
    if (rg.wordSpacing === undefined && !rg.wordSpacingKeys?.length) continue;
    const spacing = rangeWordSpacingAt(rg, local, item.wordSpacing ?? 0);
    for (let i = rg.start; i < rg.end; i++) out.set(i, spacing);
  }
  return out;
}
export function letterLineHeights(item: Item, local: Seconds): Map<number, number> | null {
  if (!item.textRanges?.some((rg) => rg.lineHeight !== undefined || rg.lineHeightKeys?.length)) return null;
  const out = new Map<number, number>();
  for (const rg of item.textRanges) {
    if (rg.lineHeight === undefined && !rg.lineHeightKeys?.length) continue;
    const value = rangeLineHeightAt(rg, local, item.lineHeight ?? 0.9);
    for (let i = rg.start; i < rg.end; i++) out.set(i, value);
  }
  return out;
}
export function letterOpacities(item: Item, local: Seconds): Map<number, number> | null {
  if (!item.textRanges?.some((rg) => rg.opacity !== undefined || rg.opacityKeys?.length)) return null;
  const out = new Map<number, number>();
  for (const rg of item.textRanges) {
    if (rg.opacity === undefined && !rg.opacityKeys?.length) continue;
    const value = rangeOpacityAt(rg, local);
    for (let i = rg.start; i < rg.end; i++) out.set(i, value);
  }
  return out;
}
export function letterBlurs(item: Item, local: Seconds): Map<number, number> | null {
  if (!item.textRanges?.some((rg) => rg.blur !== undefined || rg.blurKeys?.length)) return null;
  const out = new Map<number, number>();
  for (const rg of item.textRanges) {
    if (rg.blur === undefined && !rg.blurKeys?.length) continue;
    const value = rangeBlurAt(rg, local);
    for (let i = rg.start; i < rg.end; i++) out.set(i, value);
  }
  return out;
}
export function letterTextCases(item: Item, local: Seconds): Map<number, NonNullable<Item["textCase"]>> | null {
  if (!item.textRanges?.some((rg) => rg.textCase !== undefined || rg.textCaseKeys?.length)) return null;
  const out = new Map<number, NonNullable<Item["textCase"]>>();
  for (const rg of item.textRanges) {
    if (rg.textCase === undefined && !rg.textCaseKeys?.length) continue;
    const value = rangeTextCaseAt(rg, local, item.textCase ?? "none");
    for (let i = rg.start; i < rg.end; i++) out.set(i, value);
  }
  return out;
}
export function letterUnderlines(item: Item, local: Seconds): Map<number, boolean> | null {
  if (!item.textRanges?.some((rg) => rg.underline !== undefined || rg.underlineKeys?.length)) return null;
  const out = new Map<number, boolean>();
  for (const rg of item.textRanges) {
    if (rg.underline === undefined && !rg.underlineKeys?.length) continue;
    const value = rangeUnderlineAt(rg, local, item.underline ?? false);
    for (let i = rg.start; i < rg.end; i++) out.set(i, value);
  }
  return out;
}
/** Font weight of each letter that has a range-specific weight. */
export function letterWeights(item: Item, local: Seconds): Map<number, number> | null {
  if (!item.textRanges?.some((rg) => rg.fontWeight !== undefined || rg.fontWeightKeys?.length)) return null;
  const out = new Map<number, number>();
  for (const rg of item.textRanges) {
    if (rg.fontWeight === undefined && !rg.fontWeightKeys?.length) continue;
    const weight = rangeWeightAt(rg, local, item.fontWeight ?? 800);
    for (let i = rg.start; i < rg.end; i++) out.set(i, weight);
  }
  return out;
}
/** Italic state of each letter that has a range-specific style. */
export function letterItalics(item: Item, local: Seconds): Map<number, boolean> | null {
  if (!item.textRanges?.some((rg) => rg.italic !== undefined || rg.italicKeys?.length)) return null;
  const out = new Map<number, boolean>();
  for (const rg of item.textRanges) {
    if (rg.italic === undefined && !rg.italicKeys?.length) continue;
    const italic = rangeItalicAt(rg, local, item.italic ?? false);
    for (let i = rg.start; i < rg.end; i++) out.set(i, italic);
  }
  return out;
}

/** The item with every keyframed setting worked out for this moment (look, text, numbers, colours). */
export function resolveItem(item: Item, local: Seconds): Item {
  if (!item.lookKeys && !item.textKeys && !item.numKeys && !item.colorKeys) return item;
  const out: Item = { ...item, look: lookAt(item, local), text: textAt(item, local).text };
  for (const k of Object.keys(item.numKeys ?? {}) as NumKey[]) (out as unknown as Record<string, number>)[k] = numAt(item, k, local);
  if (item.colorKeys?.color) out.color = colorAt(item, "color", local);
  if (item.colorKeys?.fill) out.fill = colorAt(item, "fill", local);
  if (item.colorKeys?.stroke && item.stroke) out.stroke = { ...item.stroke, color: colorAt(item, "stroke", local) };
  return out;
}

/* ---------------- effect amounts that change at keyframes ---------------- */
/** Change an effect's amount (no keyframes: the whole item; otherwise at the keyframe under the playhead). */
export function setFxAmount(item: Item, fxId: string, t: Seconds, v: number, snapS = 0.02) {
  const f = item.fx?.find((q) => q.id === fxId);
  if (!f) return;
  const times = allKeyTimes(item);
  if (!times.length) { f.amount = v; delete f.keys; return; }
  const local = snapLocal(item, t, snapS);
  if (!f.keys?.length) f.keys = times.filter((x) => Math.abs(x - local) >= EPS).map((x) => ({ t: x, v: f.amount }));
  const hit = f.keys.find((q) => Math.abs(q.t - local) < EPS);
  if (hit) hit.v = v; else { f.keys.push({ t: local, v }); f.keys.sort((a, b) => a.t - b.t); }
}
/** Is the playhead on one of the item's keyframes? */
export function onKeyframe(item: Item, t: Seconds, snapS = 0.02): boolean {
  const local = t - item.start;
  return allKeyTimes(item).some((k) => Math.abs(k - local) <= snapS);
}

/** Front-to-back comparison at time t (for sorting what's drawn first): layer, then track order. */
export function stackCompare(project: import("./types").Project, t: Seconds) {
  // one number per item: its layer plus a fraction for its track (so layers can sit between two items)
  const N = project.tracks.length + 1;
  const rank = new Map(project.tracks.map((tr, i) => [tr.id, project.tracks.length - i]));
  const z = (it: Item) => layerAt(it, t - it.start) + (rank.get(it.trackId) ?? 0) / N;
  return (a: Item, b: Item) => z(a) - z(b);
}

/** How long a change of layer takes: the item crossfades from its old place in the stack to its new one. */
export const LAYER_FADE = 0.4;
/** While an item changes layer at a keyframe: the old and new layers and how far through the crossfade it is (0 → 1). */
export function layerFade(item: Item, local: Seconds): { from: number; to: number; p: number } | null {
  const ks = item.layerKeys;
  if (!ks || ks.length < 2) return null;
  for (let i = 1; i < ks.length; i++) {
    const a = ks[i - 1], b = ks[i];
    if (a.v === b.v) continue;
    const h = Math.min(LAYER_FADE / 2, (b.t - a.t) / 2, ks[i + 1] ? (ks[i + 1].t - b.t) / 2 : Infinity);
    if (h > 0 && local >= b.t - h && local < b.t + h) { const x = (local - (b.t - h)) / (2 * h); return { from: a.v, to: b.v, p: x * x * (3 - 2 * x) }; }
  }
  return null;
}
/** What's drawn at time t, back to front. An item changing layer is drawn twice for a moment: fading out at its old place, in at its new one. */
export function stackAt(project: import("./types").Project, t: Seconds, items: Item[]): { it: Item; alpha: number; ghost: boolean }[] {
  const N = project.tracks.length + 1;
  const rank = new Map(project.tracks.map((tr, i) => [tr.id, project.tracks.length - i]));
  const out: { it: Item; alpha: number; ghost: boolean; z: number }[] = [];
  for (const it of items) {
    const r = (rank.get(it.trackId) ?? 0) / N, f = layerFade(it, t - it.start);
    if (!f) { out.push({ it, alpha: 1, ghost: false, z: layerAt(it, t - it.start) + r }); continue; }
    // the item stays fully drawn at the lower of its two places; a copy at the higher one fades (in when it's
    // rising, out when it's sinking), so only what it passes changes — the item itself never fades
    const up = f.to > f.from, lo = up ? f.from : f.to, hi = up ? f.to : f.from;
    out.push({ it, alpha: 1, ghost: false, z: lo + r });
    out.push({ it, alpha: up ? f.p : 1 - f.p, ghost: true, z: hi + r + 1e-6 });
  }
  return out.sort((a, b) => a.z - b.z);
}

/** The text as shown at local time, including text-keyframe morphing. */
export function textShown(item: Item, local: Seconds): { text: string; morph?: MorphChar[]; from?: string; to?: string; u?: number } {
  return textAt(item, local);
}

/** Move several keyframe times of an item at once (every kind of key): `map` gives a key's new time, or null to leave it. */
export function remapKeyTimes(item: Item, map: (t: Seconds) => Seconds | null) {
  const fix = <K extends { t: number }>(ks: K[] | undefined) => { if (!ks) return; for (const k of ks) { const n = map(k.t); if (n != null) k.t = n; } ks.sort((a, b) => a.t - b.t); };
  for (const ks of Object.values(item.keys)) fix(ks);
  for (const ks of Object.values(item.lookKeys ?? {})) fix(ks);
  for (const ks of Object.values(item.numKeys ?? {})) fix(ks);
  for (const ks of Object.values(item.colorKeys ?? {})) fix(ks);
  fix(item.textKeys); fix(item.shapeKeys); fix(item.bentoKeys); fix(item.layerKeys);
  item.textRanges?.forEach((rg) => { fix(rg.keys); fix(rg.fontKeys); fix(rg.fontSizeKeys); fix(rg.letterSpacingKeys); fix(rg.wordSpacingKeys); fix(rg.lineHeightKeys); fix(rg.opacityKeys); fix(rg.blurKeys); fix(rg.textCaseKeys); fix(rg.underlineKeys); fix(rg.fontWeightKeys); fix(rg.italicKeys); });
  item.fx?.forEach((f) => fix(f.keys));
  for (const st of item.strokes ?? []) { const a = map(st.a), b = map(st.b); if (a != null) st.a = a; if (b != null) st.b = b; }
}
