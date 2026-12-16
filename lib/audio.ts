import { mixBlocks, joinMix, type Mix, type VoiceSettings } from "./mixer";
import type { Session } from "./types";
import { catalogClipUrl, isCatalogClip } from "./clip";
export function supportedMime(video = false) {
  const candidates = video
    ? ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/mp4", "video/webm"]
    : ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg"];
  return (
    candidates.find((t) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t)) || ""
  );
}
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export function pause(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Canceled", "AbortError"));
    const abort = () => {
      clearTimeout(timer);
      reject(new DOMException("Canceled", "AbortError"));
    };
    const timer = setTimeout(
      () => {
        signal?.removeEventListener("abort", abort);
        resolve();
      },
      Math.max(0, ms),
    );
    signal?.addEventListener("abort", abort, { once: true });
  });
}
export async function seek(video: HTMLMediaElement, t: number, signal?: AbortSignal) {
  function waitFor(event: "loadedmetadata" | "seeked") {
    signal?.throwIfAborted();
    return new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        video.removeEventListener(event, done);
        video.removeEventListener("error", failed);
        signal?.removeEventListener("abort", aborted);
      };
      const done = () => {
        // A previous seek can have queued its event before the next one began.
        if (event === "seeked" && video.seeking) return;
        cleanup();
        resolve();
      };
      const failed = () => {
        cleanup();
        reject(new Error("Could not open the video."));
      };
      const aborted = () => {
        cleanup();
        reject(signal?.reason);
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(
          new Error(
            event === "loadedmetadata"
              ? "The video could not load. Check your connection."
              : "Could not seek to the selected frame.",
          ),
        );
      }, 20000);
      if (video.error) return failed();
      video.addEventListener(event, done);
      video.addEventListener("error", failed);
      signal?.addEventListener("abort", aborted, { once: true });
    });
  }
  signal?.throwIfAborted();
  if (video.readyState < 1) await waitFor("loadedmetadata");
  // Pressing play immediately after dragging should join the pending seek.
  if (video.seeking && Math.abs(video.currentTime - t) < 0.001) return waitFor("seeked");
  if (!video.seeking && Math.abs(video.currentTime - t) < 0.001 && video.readyState >= 2) return;
  signal?.throwIfAborted();
  video.currentTime = t;
  await waitFor("seeked");
}
export async function recordAudio(
  stream: MediaStream,
  seconds: number,
  signal: AbortSignal,
  onProgress: (n: number) => void,
  onStart?: () => Promise<void>,
) {
  if (!supportedMime())
    throw new Error("This browser does not support recording. Try Chrome, Edge or Safari.");
  if (!stream.getAudioTracks().some((t) => t.readyState === "live"))
    throw new Error("The microphone was disconnected.");
  const recorder = new MediaRecorder(stream, { mimeType: supportedMime() });
  const chunks: BlobPart[] = [];
  signal.throwIfAborted();
  await onStart?.();
  signal.throwIfAborted();
  return new Promise<{ blob: Blob; duration: number }>((resolve, reject) => {
    const started = performance.now();
    const elapsed = () => (performance.now() - started) / 1000;
    const stop = () => {
      if (recorder.state !== "inactive") recorder.stop();
    };
    const cleanup = () => {
      clearTimeout(timer);
      clearInterval(interval);
      signal.removeEventListener("abort", cancel);
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
      stop();
    };
    const cancel = () => {
      cleanup();
      reject(signal.reason);
    };
    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    recorder.onerror = () => {
      cleanup();
      reject(new Error("Microphone recording stopped. Try again."));
    };
    recorder.onstop = () => {
      cleanup();
      if (
        !chunks.length ||
        !stream.getAudioTracks().some((track) => track.readyState === "live") ||
        elapsed() < seconds - 0.25
      ) {
        reject(new Error("Recording was interrupted. Check your microphone and record the take again."));
        return;
      }
      resolve({
        blob: new Blob(chunks, { type: recorder.mimeType }),
        duration: Math.min(seconds, elapsed()),
      });
    };
    recorder.start(200);
    const interval = setInterval(() => onProgress(Math.min(1, elapsed() / seconds)), 60);
    const timer = setTimeout(stop, Math.max(0, (seconds - elapsed()) * 1000));
    signal.addEventListener("abort", cancel, { once: true });
  });
}
export function wav(buffer: AudioBuffer, start = 0, end = buffer.duration) {
  const from = Math.floor(start * buffer.sampleRate),
    length = Math.max(0, Math.min(buffer.length - from, Math.round(end * buffer.sampleRate) - from));
  const channels = buffer.numberOfChannels;
  const data = new ArrayBuffer(44 + length * channels * 2),
    view = new DataView(data);
  const str = (n: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(n + i, s.charCodeAt(i));
  };
  str(0, "RIFF");
  view.setUint32(4, 36 + length * channels * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  str(36, "data");
  view.setUint32(40, length * channels * 2, true);
  const samples = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  for (let i = 0; i < length; i++)
    for (let c = 0; c < channels; c++) {
      const x = Math.max(-1, Math.min(1, samples[c][from + i] || 0));
      view.setInt16(44 + (i * channels + c) * 2, x < 0 ? x * 32768 : x * 32767, true);
    }
  return new Blob([data], { type: "audio/wav" });
}
export async function mixedAudio(
  session: Session,
  backgroundGain = 0.5,
  signal?: AbortSignal,
  voice?: VoiceSettings,
) {
  return joinMix(mixBlocks(session, backgroundGain, signal, voice), session.snapshot.duration);
}

export async function mixWav(blocks: AsyncIterable<AudioBuffer>) {
  const pcm: Blob[] = [];
  let header: ArrayBuffer | undefined;
  let bytes = 0;
  for await (const part of blocks) {
    const file = wav(part);
    header ??= await file.slice(0, 44).arrayBuffer();
    pcm.push(file.slice(44));
    bytes += file.size - 44;
  }
  if (!header) throw new Error("Could not play this track.");
  const view = new DataView(header);
  view.setUint32(4, bytes + 36, true);
  view.setUint32(40, bytes, true);
  return new Blob([header, ...pcm], { type: "audio/wav" });
}

function drawExportFrame(drawing: CanvasRenderingContext2D, frame: CanvasImageSource, license: string) {
  const canvas = drawing.canvas;
  drawing.drawImage(frame, 0, 0, canvas.width, canvas.height);
  if (!license.includes("Blender")) return;
  drawing.fillStyle = "#0009";
  const fontSize = Math.max(9, Math.min(16, canvas.width / 60));
  const twoRows = canvas.width < 460;
  const strip = fontSize * (twoRows ? 3.6 : 2.2);
  const left = Math.min(14, canvas.width * 0.035);
  drawing.fillRect(0, canvas.height - strip, canvas.width, strip);
  drawing.fillStyle = "white";
  drawing.font = `${fontSize}px sans-serif`;
  drawing.fillText(
    "Made with DubRoom",
    left,
    canvas.height - fontSize * (twoRows ? 2 : 0.75),
    canvas.width - 2 * left,
  );
  drawing.textAlign = twoRows ? "left" : "right";
  drawing.fillText(
    `${license} · adaptation`,
    twoRows ? left : canvas.width - left,
    canvas.height - 0.75 * fontSize,
    canvas.width * (twoRows ? 0.93 : 0.65),
  );
  drawing.textAlign = "left";
}

export async function renderVideo(
  session: Session,
  mix: Mix,
  onProgress: (p: number) => void,
  signal: AbortSignal,
  previewUrl?: string,
) {
  const src = session.snapshot.video;
  if (!isCatalogClip(src)) return encodeClip(session, mix, onProgress, signal);
  const preview = previewUrl?.startsWith("blob:") ? previewUrl : undefined;
  const video = preview ?? (await catalogClipUrl(src, signal));
  try {
    const buffered = { ...session, snapshot: { ...session.snapshot, video } };
    return await encodeClip(buffered, mix, onProgress, signal);
  } finally {
    if (!preview) URL.revokeObjectURL(video);
  }
}

async function encodeClip(session: Session, mix: Mix, onProgress: (p: number) => void, signal: AbortSignal) {
  if (
    typeof VideoDecoder !== "undefined" &&
    typeof VideoEncoder !== "undefined" &&
    typeof AudioEncoder !== "undefined"
  ) {
    const { renderTimeline } = await import("./video-export");
    const blob = await renderTimeline(session.snapshot, mix, drawExportFrame, onProgress, signal);
    if (blob) return blob;
  }
  return recordVideoInRealTime(
    session,
    mix instanceof AudioBuffer ? mix : await joinMix(mix, session.snapshot.duration),
    onProgress,
    signal,
  );
}

async function recordVideoInRealTime(
  session: Session,
  mix: AudioBuffer,
  onProgress: (p: number) => void,
  signal: AbortSignal,
) {
  const mime = supportedMime(true);
  if (!mime)
    throw new Error(
      "Video export is unavailable in this browser. Download the WAV file or open Chrome or Edge.",
    );
  const scene = session.snapshot;
  const video = document.createElement("video");
  video.crossOrigin = "anonymous";
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = scene.video;
  const context = new AudioContext();
  let capture: MediaStream | undefined;
  let frame = 0;
  let recorder: MediaRecorder | undefined;
  try {
    await context.resume();
    await seek(video, scene.offset, signal);
    signal.throwIfAborted();
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(2, 2 * Math.round((video.videoWidth * scale) / 2));
    canvas.height = Math.max(2, 2 * Math.round((video.videoHeight * scale) / 2));
    const drawing = canvas.getContext("2d")!;
    drawing.drawImage(video, 0, 0, canvas.width, canvas.height);
    capture = canvas.captureStream(30);
    const destination = context.createMediaStreamDestination();
    const source = context.createBufferSource();
    source.buffer = mix;
    source.connect(destination);
    // Prime the destination before starting the recorder. A cold Web Audio
    // graph can otherwise omit the first few hundred milliseconds of sound.
    const prime = context.createConstantSource();
    prime.offset.value = 0;
    prime.connect(destination);
    prime.start();
    await pause(400, signal);
    prime.stop();
    prime.disconnect();
    capture.addTrack(destination.stream.getAudioTracks()[0]);
    const chunks: BlobPart[] = [];
    recorder = new MediaRecorder(capture, {
      mimeType: mime,
      videoBitsPerSecond: 2_500_000,
      audioBitsPerSecond: 96000,
    });
    const completed = new Promise<Blob>((resolve, reject) => {
      recorder!.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      recorder!.onerror = () => reject(new Error("Could not encode the video."));
      recorder!.onstop = () =>
        signal.aborted
          ? reject(new DOMException("Canceled", "AbortError"))
          : resolve(new Blob(chunks, { type: mime }));
    });
    void completed.catch(() => {});
    const draw = () => {
      drawExportFrame(drawing, video, scene.license);
      frame = requestAnimationFrame(draw);
    };
    await video.play();
    recorder.start(250);
    source.start();
    draw();
    const began = performance.now();
    let aborted = false;
    while (performance.now() - began < scene.duration * 1000) {
      if (signal.aborted) {
        aborted = true;
        break;
      }
      if (document.hidden)
        throw new Error(
          "Export stopped because the tab was hidden. Start another export and keep the tab visible.",
        );
      onProgress(Math.min(0.99, (performance.now() - began) / scene.duration / 1000));
      await pause(80);
      if (video.error) throw new Error("A video error occurred during export.");
      if (video.readyState < 3 && !video.ended)
        throw new Error("The video is buffering. Wait for it to load, then export again.");
    }
    source.stop();
    video.pause();
    recorder.stop();
    const blob = await completed;
    if (aborted) signal.throwIfAborted();
    onProgress(1);
    return blob;
  } finally {
    cancelAnimationFrame(frame);
    if (recorder?.state === "recording") {
      recorder.onstop = null;
      recorder.stop();
    }
    capture?.getTracks().forEach((t) => t.stop());
    video.pause();
    video.removeAttribute("src");
    video.load();
    await context.close();
  }
}
export type PendingTake = {
  id: string;
  sessionId: string;
  userId?: string;
  lineId: string;
  blob: Blob;
  duration: number;
};
async function pendingDb() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("dubroom-pending-audio", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("takes", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export async function pendingSave(take: PendingTake) {
  const db = await pendingDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("takes", "readwrite");
      tx.objectStore("takes").put(take);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
export async function pendingDelete(id: string) {
  const db = await pendingDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("takes", "readwrite");
      tx.objectStore("takes").delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
export async function pendingList(sessionId: string, userId?: string) {
  const db = await pendingDb();
  try {
    return await new Promise<PendingTake[]>((resolve, reject) => {
      const r = db.transaction("takes").objectStore("takes").getAll();
      r.onsuccess = () =>
        resolve(
          r.result.filter((t) => t.sessionId === sessionId && (!userId || !t.userId || t.userId === userId)),
        );
      r.onerror = () => reject(r.error);
    });
  } finally {
    db.close();
  }
}
