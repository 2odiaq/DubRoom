import type { Line, Scene } from "./types";

/** Starter scenes belong to the catalogue. Saving one creates a private copy. */
export function editableScene(scene: Scene): Scene {
  return scene.owner ? scene : { ...scene, id: "", visibility: "private", version: 1 };
}

export function validTiming(line: Line, duration: number) {
  return line.start >= 0 && line.end <= duration && line.end - line.start >= minLine - 1e-8;
}

// Two media elements can start a few frames apart. A seek interrupts audio,
// so wait for persistent drift and let the decoder settle after a correction.
export function trackAudioDrift() {
  let since: number | undefined;
  let nextCheck = 0;
  return (now: number, drift: number) => {
    if (now < nextCheck || Math.abs(drift) <= 0.1) {
      since = undefined;
      return false;
    }
    since ??= now;
    if (now - since < 300) return false;
    since = undefined;
    nextCheck = now + 1000;
    return true;
  };
}

const millis = (t: number) => Math.round(t * 1000) / 1000;

/** AI timestamps refer to the full file. Subtitle files are scene-relative. */
export function fitCues(lines: Line[], duration: number, offset = 0) {
  const fitted: Line[] = [];
  let trimmed = 0;
  for (const line of lines) {
    const start = millis(line.start - offset);
    const end = millis(line.end - offset);
    const cue = {
      ...line,
      text: line.text.trim(),
      start: Math.max(0, start),
      end: Math.min(duration, end),
    };
    if (!cue.text || !validTiming(cue, duration)) continue;
    if (cue.start !== start || cue.end !== end) trimmed++;
    fitted.push(cue);
  }
  return {
    lines: fitted.sort((a, b) => a.start - b.start),
    skipped: lines.length - fitted.length,
    trimmed,
  };
}

export type Interval = Pick<Line, "start" | "end">;
export type DragMode = "draw" | "move" | "start" | "end";
export const minLine = 0.1;
export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

// Pointer positions are always relative to the trimmed scene, not the source file.
export function dragInterval(
  mode: DragMode,
  base: Interval,
  anchor: number,
  pointer: number,
  duration: number,
): Interval {
  const pos = clamp(pointer, 0, duration);
  const a = clamp(base.start, 0, duration - minLine);
  const b = clamp(base.end, millis(a + minLine), duration);
  if (mode === "draw") {
    const edge = clamp(anchor, 0, duration);
    const start = Math.min(duration - minLine, edge, pos);
    return { start: millis(start), end: millis(Math.max(start + minLine, edge, pos)) };
  }
  if (mode === "start") return { start: millis(Math.min(pos, b - minLine)), end: b };
  if (mode === "end") return { start: a, end: millis(Math.max(pos, a + minLine)) };
  const shift = clamp(pos - anchor, -a, duration - b);
  return { start: millis(a + shift), end: millis(b + shift) };
}

export function clipStamp(t: number) {
  const ms = Math.round(Math.max(0, t) * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    pad(Math.floor(ms / 60000)) +
    ":" +
    pad(Math.floor(ms / 1000) % 60) +
    "." +
    String(ms % 1000).padStart(3, "0")
  );
}

export function lineAtCursor(at: number, duration: number, lines: Line[]) {
  const start = millis(clamp(at, 0, duration - minLine));
  const next = lines.find((line) => line.start >= start + minLine);
  return { start, end: millis(Math.min(duration, start + 3, next?.start ?? duration)) };
}

// Overlapping dialogue stays selectable on separate rows.
export function cueRows(lines: Line[]) {
  const ends: number[] = [];
  return lines.map((line) => {
    let row = ends.findIndex((t) => t <= line.start);
    if (row === -1) row = ends.length;
    ends[row] = line.end;
    return row;
  });
}
