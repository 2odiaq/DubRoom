import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: ["lib/editor-playback.ts"],
  bundle: true,
  format: "esm",
  write: false,
});
const { playEditorPreview, scrub } = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);

// Dispatch media events explicitly so an interrupted seek, pause or stall can be
// tested independently of the browser's network and decoder timing.
class Media extends EventTarget {
  time = 0;
  duration = 22.742;
  seeking = false;
  paused = true;
  playbackRate = 1;
  readyState = 4;
  seeks = [];
  quality = { totalVideoFrames: 0, droppedVideoFrames: 0 };
  getVideoPlaybackQuality() { return this.quality; }
  get ended() { return this.time >= this.duration; }
  get currentTime() { return this.time; }
  set currentTime(time) {
    this.time = time;
    this.seeking = true;
    this.seeks.push(time);
    this.emit("seeking");
    queueMicrotask(() => {
      this.seeking = false;
      this.emit("seeked");
    });
  }
  emit(type) { this.dispatchEvent(new Event(type)); }
  pause() { this.paused = true; }
  async play() {
    this.paused = false;
    this.emit("playing");
  }
}

function setup(t, options = {}) {
  const video = new Media();
  const voice = new Media();
  const positions = [];
  const stops = [];
  let now = 100;
  t.mock.method(performance, "now", () => now);
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  t.after(() => {
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  });
  const start = () => playEditorPreview({
    video, voice, offset: 2, start: 5, end: 15,
    loopStart: () => undefined,
    onPosition: (at) => positions.push(at),
    onStop: (error) => stops.push(error),
    ...options,
  });
  function advance(seconds, time) {
    now += seconds * 1000;
    video.time = time;
    video.emit("timeupdate");
  }
  return { video, voice, start, positions, stops, advance };
}

test("dragging keeps only the last pending frame and playback joins the matching seek", async (t) => {
  const { video, voice, start } = setup(t);
  scrub(video, 1);
  const cancel = scrub(video, 3);
  cancel();
  scrub(video, 7);
  await setImmediate();
  assert.deepEqual(video.seeks, [1, 7]);
  video.currentTime = 7;
  const pause = start();
  video.emit("seeked"); // stale event while seeking
  assert.equal(voice.paused, true);
  await setImmediate();
  assert.deepEqual(video.seeks, [1, 7, 7]);
  assert.equal(voice.paused, false);
  video.time = 7.021;
  assert.ok(Math.abs(pause() - 5.021) < 1e-8);
  assert.ok(video.paused && voice.paused);
});

test("cancelled startup cannot play over a new preview or move its cursor", async (t) => {
  const { video, voice, start, positions, stops } = setup(t);
  const cancel = start();
  cancel();
  await setImmediate();
  assert.ok(video.paused && voice.paused);
  assert.deepEqual(positions, [5]);
  assert.deepEqual(stops, []);
});

test("voice follows buffering, a silent stall and a native video pause", async (t) => {
  const { video, voice, start, positions, stops, advance } = setup(t);
  start();
  await setImmediate();
  video.emit("waiting");
  assert.ok(voice.paused);
  advance(0.35, 7.2);
  video.emit("playing");
  assert.equal(voice.currentTime, video.currentTime);
  assert.equal(voice.paused, false);
  advance(0.3, 7.2);
  assert.ok(voice.paused);
  advance(0.1, 7.3);
  assert.equal(voice.paused, false);
  video.pause();
  video.emit("pause");
  assert.ok(voice.paused);
  assert.equal(positions.at(-1), 5.3);
  assert.deepEqual(stops, [undefined]);
});

test("small persistent voice lag catches up without repeatedly seeking through speech", async (t) => {
  const { voice, start, advance } = setup(t);
  const cancel = start();
  await setImmediate();
  voice.time = 7.05;
  advance(0.2, 7.2);
  voice.time = 7.45;
  advance(0.4, 7.6);
  assert.ok(voice.playbackRate > 1);
  voice.time = 10.08;
  advance(2.5, 10.1);
  assert.equal(voice.playbackRate, 1);
  assert.deepEqual(voice.seeks, [7]);
  voice.time = 10.45;
  advance(0.2, 10.3);
  voice.time = 10.85;
  advance(0.4, 10.7);
  assert.ok(voice.playbackRate < 1);
  cancel();
  assert.equal(voice.playbackRate, 1);
});

test("a jump to EOF retries the last good frame once and never commits the bogus timestamp", async (t) => {
  const { video, voice, start, advance, positions, stops } = setup(t);
  start();
  await setImmediate();
  advance(0.5, 7.5);
  advance(0.01, video.duration);
  await setImmediate();
  assert.equal(video.currentTime, 7.5);
  assert.equal(voice.currentTime, 7.5);
  assert.ok(!video.paused && !voice.paused);
  advance(0.03, video.duration);
  assert.ok(video.paused && voice.paused);
  assert.deepEqual(stops, ["Could not seek to the selected frame."]);
  assert.ok(positions.every((p) => p <= 5.5));
});

test("a running clock with only dropped frames returns to the last picture", async (t) => {
  const { video, start, advance } = setup(t);
  const pause = start();
  await setImmediate();
  video.quality = { totalVideoFrames: 5, droppedVideoFrames: 1 };
  advance(0.2, 7.2);
  video.quality = { totalVideoFrames: 30, droppedVideoFrames: 26 };
  advance(0.85, 8.05);
  await setImmediate();
  assert.equal(video.currentTime, 7.2);
  assert.equal(video.paused, false);
  pause();
});

test("a real selection boundary loops only when requested, then pauses both tracks", async (t) => {
  let repeat = true;
  const { video, voice, start, advance, positions, stops } = setup(t, {
    end: 6, loopStart: () => repeat ? 5 : undefined,
  });
  start();
  await setImmediate();
  advance(1, 8);
  await setImmediate();
  assert.equal(video.currentTime, 7);
  assert.equal(voice.currentTime, 7);
  assert.deepEqual(stops, []);
  repeat = false;
  advance(1, 8);
  assert.ok(video.paused && voice.paused);
  assert.equal(positions.at(-1), 6);
  assert.deepEqual(stops, [undefined]);
});
