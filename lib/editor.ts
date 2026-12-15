import type { Line, Scene } from "./types";

/** Starter scenes belong to the catalogue. Saving one creates a private copy. */
export function editableScene(scene: Scene): Scene {
  return scene.owner ? scene : { ...scene, id: "", visibility: "private", version: 1 };
}

export function validTiming(line: Line, duration: number) {
  return line.start >= 0 && line.end <= duration && line.end - line.start >= 0.1 - 1e-8;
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

/** Append after the last line when possible, then try the largest free gap. */
export function nextCue(lines: Line[], duration: number) {
  let cursor = 0;
  let gap = { start: 0, end: 0 };
  for (const line of [...lines].sort((a, b) => a.start - b.start)) {
    if (!validTiming(line, duration)) continue;
    if (line.start - cursor > gap.end - gap.start)
      gap = { start: cursor, end: line.start };
    cursor = Math.max(cursor, line.end);
  }
  if (duration - cursor >= 0.5) gap = { start: cursor, end: duration };
  if (gap.end - gap.start < 0.5)
    return { start: millis(Math.max(0, duration - 3)), end: duration };
  return { start: gap.start, end: Math.min(gap.end, millis(gap.start + 3)) };
}
