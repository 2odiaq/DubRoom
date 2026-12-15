import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: ["lib/editor.ts"],
  bundle: true,
  format: "esm",
  write: false,
});
const { editableScene, fitCues, nextCue, validTiming } = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);
const cue = (start, end, text = "Hello") => ({ start, end, text });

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

test("new lines prefer unused time, including gaps between existing lines", () => {
  assert.deepEqual(nextCue([cue(1, 2)], 8), { start: 2, end: 5 });
  assert.deepEqual(nextCue([cue(5, 8), cue(0, 2), cue(1, 4)], 8), { start: 4, end: 5 });
  assert.deepEqual(nextCue([cue(0, 1)], 1), { start: 0, end: 1 });
});
