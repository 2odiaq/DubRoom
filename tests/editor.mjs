import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: ["lib/editor.ts"],
  bundle: true,
  format: "esm",
  write: false,
});
const { editableScene, fitCues, dragInterval, clipStamp, lineAtCursor, cueRows, validTiming, trackAudioDrift } = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);
const cue = (start, end, text = "Hello") => ({ start, end, text });

test("reference audio ignores startup jitter and cannot seek repeatedly while settling", () => {
  const needsSync = trackAudioDrift();
  assert.equal(needsSync(0, -0.13), false);
  assert.equal(needsSync(150, -0.02), false);
  assert.equal(needsSync(400, 0.18), false);
  assert.equal(needsSync(700, 0.18), true);
  assert.equal(needsSync(750, -0.2), false);
  assert.equal(needsSync(1100, -0.2), false);
  assert.equal(needsSync(1750, -0.2), false);
  assert.equal(needsSync(2050, -0.2), true);
});

test("editing a starter scene produces a private copy without changing the source", () => {
  const starter = { id: "sintel", visibility: "public", version: 3 };
  assert.deepEqual(editableScene(starter), { id: "", visibility: "private", version: 1 });
  assert.equal(starter.visibility, "public");
  const owned = { ...starter, owner: "owner-id" };
  assert.deepEqual(editableScene(owned), owned);
});

test("transcription timestamps are relative to the selected clip and sorted", () => {
  const source = [cue(14.56, 20), cue(9, 12.35), cue(6, 8), cue(11, 12, " ")];
  assert.deepEqual(fitCues(source, 5, 10), {
    lines: [cue(0, 2.35), cue(4.56, 5)],
    skipped: 2,
    trimmed: 2,
  });
  assert.equal(source[0].start, 14.56);
});

test("subtitle timestamps stay scene-relative and discard unrecordable fragments", () => {
  assert.deepEqual(fitCues([cue(0, 0.1), cue(1, 3.001), cue(2.95, 4), cue(8, 9)], 3), {
    lines: [cue(0, 0.1), cue(1, 3)],
    skipped: 2,
    trimmed: 1,
  });
  assert.ok(validTiming(cue(1.1, 1.2), 3));
  assert.ok(!validTiming(cue(NaN, 1), 3));
  assert.ok(!validTiming(cue(1, 1), 3));
  assert.ok(!validTiming(cue(1, 3.01), 3));
});

test("drawing in either direction produces the same trimmed time range", () => {
  const base = { start: 2, end: 4 };
  assert.deepEqual(dragInterval("draw", base, 3.456, 1.123, 30), { start: 1.123, end: 3.456 });
  assert.deepEqual(dragInterval("draw", base, 1.123, 3.456, 30), { start: 1.123, end: 3.456 });
  assert.deepEqual(dragInterval("draw", base, 29.99, 60, 30), { start: 29.9, end: 30 });
  assert.equal(clipStamp(1199.9996), "20:00.000");
});

test("handles do not cross, and moving at either edge preserves length", () => {
  const base = { start: 3, end: 5 };
  assert.deepEqual(dragInterval("start", base, 3, 7, 10), { start: 4.9, end: 5 });
  assert.deepEqual(dragInterval("end", base, 5, 0, 10), { start: 3, end: 3.1 });
  assert.deepEqual(dragInterval("move", base, 3.5, 0, 10), { start: 0, end: 2 });
  assert.deepEqual(dragInterval("move", base, 4, 10, 10), { start: 8, end: 10 });
  assert.deepEqual(dragInterval("move", base, 4, 6.225, 10), { start: 5.225, end: 7.225 });
});

test("new lines start at the playhead and respect the next cue or clip end", () => {
  assert.deepEqual(lineAtCursor(1194, 1200, []), { start: 1194, end: 1197 });
  assert.deepEqual(lineAtCursor(1194, 1200, [cue(1195, 1198)]), { start: 1194, end: 1195 });
  assert.deepEqual(lineAtCursor(1200, 1200, []), { start: 1199.9, end: 1200 });
});

test("simultaneous dialogue is laid out in separate rows that can be reused", () => {
  assert.deepEqual(cueRows([cue(0, 4), cue(1, 2), cue(1, 4), cue(2, 3), cue(4, 5)]), [0, 1, 2, 1, 0]);
});
