import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: ["lib/mp4-timing.ts"],
  bundle: true,
  format: "esm",
  write: false,
});
const { prepareClip, repairedPreview } = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);

function words(...values) {
  const bytes = Buffer.alloc(values.length * 4);
  values.forEach((value, i) => bytes.writeUInt32BE(value, i * 4));
  return bytes;
}

function box(type, ...parts) {
  const contents = Buffer.concat(parts);
  return Buffer.concat([words(8 + contents.length), Buffer.from(type), contents]);
}

// Minimal MP4 sample tables. The predicted frame following each keyframe
// duplicates its timestamp. The intervening B-frame must stay at time 100.
const media = box("mdat", Buffer.alloc(65536, 0x7b));
function fixture({ front = false, step = 100, sync = [1, 6], runs = [1, 100, 2, 0, 1, 200, 1, 0, 1, 100, 1, 0, 1, 100] } = {}) {
  const stbl = box("stbl",
    box("stts", words(0, 1, 8, step)),
    box("stss", words(0, sync.length, ...sync)),
    box("ctts", words(0, runs.length / 2, ...runs)),
  );
  const handler = box("hdlr", words(0, 0), Buffer.from("vide"));
  const movie = box("moov", box("trak", box("mdia", handler, box("minf", stbl))));
  const header = box("ftyp", Buffer.from("isom"));
  return new File([header, ...(front ? [movie, media] : [media, movie])], "clip.mp4", { type: "video/mp4" });
}

function timestamps(bytes) {
  const start = bytes.lastIndexOf("ctts");
  const times = [];
  for (let i = 0; i < bytes.readUInt32BE(start + 8); i++) {
    const n = bytes.readUInt32BE(start + 12 + i * 8);
    const offset = bytes.readUInt32BE(start + 16 + i * 8);
    for (let j = 0; j < n; j++) times.push(times.length * 100 + offset);
  }
  return times;
}

const signal = new AbortController().signal;
for (const front of [false, true]) {
  test("repairs duplicate presentation times without moving encoded bytes, fast start = " + front, async () => {
    const file = fixture({ front });
    const fixed = await prepareClip(file, signal);
    const before = Buffer.from(await file.arrayBuffer());
    const after = Buffer.from(await fixed.arrayBuffer());
    assert.deepEqual(timestamps(before), [100, 100, 200, 500, 400, 600, 600, 800]);
    assert.deepEqual(timestamps(after), [100, 300, 200, 500, 400, 600, 700, 800]);
    assert.equal(before.indexOf("mdat"), after.indexOf("mdat"));
    assert.ok(after.includes(media));
    assert.equal(fixed.name, file.name);
    assert.equal(await prepareClip(fixed, signal), fixed);
  });
}

test("a growing index before the media payload preserves all chunk addresses", async () => {
  const file = fixture({ front: true, sync: [1], runs: [1, 100, 2, 0, 1, 200, 1, 0, 3, 100] });
  const fixed = await prepareClip(file, signal);
  const before = Buffer.from(await file.arrayBuffer());
  const after = Buffer.from(await fixed.arrayBuffer());
  assert.equal(after.indexOf("mdat"), before.indexOf("mdat"));
  assert.ok(after.includes(media));
  assert.ok(after.indexOf("moov") > after.indexOf("mdat"));
  assert.deepEqual(timestamps(after), [100, 300, 200, 500, 400, 600, 700, 800]);
  assert.equal(await prepareClip(fixed, signal), fixed);
});

test("unrelated layouts and unverified timestamp conflicts pass through untouched", async () => {
  for (const file of [
    fixture({ runs: [8, 100] }), fixture({ step: 0 }), fixture({ sync: [1] }),
    fixture({ runs: [0xffffffff, 100] }), fixture({ runs: [1, 100, 7, 0], sync: [2] }),
    new File([words(100000), "ftyp"], "truncated.mp4", { type: "video/mp4" }),
    new File(["webm"], "clip.webm", { type: "video/webm" }),
  ]) assert.equal(await prepareClip(file, signal), file);
});

test("saved clips are range-probed and only damaged ones need a local copy", async (t) => {
  let file = fixture({ runs: [8, 100] });
  let fullReads = 0;
  t.mock.method(globalThis, "fetch", async (_, options) => {
    const range = options.headers?.Range;
    if (!range) {
      fullReads++;
      return new Response(file);
    }
    const [start, end] = range.slice(6).split("-").map(Number);
    return new Response(file.slice(start, end + 1), { status: 206 });
  });
  assert.equal(await repairedPreview("/api/media/example", signal), undefined);
  assert.equal(fullReads, 0);
  file = fixture();
  const url = await repairedPreview("/api/media/example", signal);
  assert.equal(fullReads, 1);
  assert.match(url, /^blob:/);
  URL.revokeObjectURL(url);
});
