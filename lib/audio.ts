import type { Session } from "./types";
export function supportedMime(video = false) {
  const candidates = video
    ? [
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/mp4",
        "video/webm",
      ]
    : ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg"];
  return (
    candidates.find(
      (t) =>
        typeof MediaRecorder !== "undefined" &&
        MediaRecorder.isTypeSupported(t),
    ) || ""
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
    if (signal?.aborted)
      return reject(new DOMException("Скасовано", "AbortError"));
    const abort = () => {
      clearTimeout(timer);
      reject(new DOMException("Скасовано", "AbortError"));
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
export async function seek(video: HTMLVideoElement, t: number) {
  if (video.readyState < 1)
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error("Відео не завантажилось. Перевір мережу."));
      }, 20000);
      const cleanup = () => {
        clearTimeout(timer);
        video.removeEventListener("loadedmetadata", ok);
        video.removeEventListener("error", bad);
      };
      const ok = () => {
        cleanup();
        resolve();
      };
      const bad = () => {
        cleanup();
        reject(new Error("Не вдалося відкрити відео."));
      };
      video.addEventListener("loadedmetadata", ok, { once: true });
      video.addEventListener("error", bad, { once: true });
    });
  if (Math.abs(video.currentTime - t) < 0.03 && video.readyState >= 2) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Не вдалося перейти до потрібного кадру."));
    }, 20000);
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener("seeked", ok);
    };
    const ok = () => {
      cleanup();
      resolve();
    };
    video.addEventListener("seeked", ok, { once: true });
    video.currentTime = t;
  });
}
export async function recordAudio(
  stream: MediaStream,
  seconds: number,
  signal: AbortSignal,
  onProgress: (n: number) => void,
  onStart?: () => Promise<void>,
) {
  if (!supportedMime())
    throw new Error(
      "Цей браузер не підтримує запис. Спробуй Chrome, Edge або Safari.",
    );
  if (!stream.getAudioTracks().some((t) => t.readyState === "live"))
    throw new Error("Мікрофон від’єднано.");
  const recorder = new MediaRecorder(stream, { mimeType: supportedMime() });
  const chunks: BlobPart[] = [];
  let started = 0;
  let interval: ReturnType<typeof setInterval>;
  const result = new Promise<{ blob: Blob; duration: number }>(
    (resolve, reject) => {
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      recorder.onerror = () =>
        reject(new Error("Мікрофон перервав запис. Спробуй ще раз."));
      recorder.onstop = () => {
        clearInterval(interval);
        signal.removeEventListener("abort", abort);
        if (signal.aborted) reject(new DOMException("Скасовано", "AbortError"));
        else if (
          !stream.getAudioTracks().some((t) => t.readyState === "live") ||
          (performance.now() - started) / 1000 < seconds - 0.25
        )
          reject(
            new Error(
              "Запис перервався. Перевір мікрофон і запиши дубль ще раз.",
            ),
          );
        else
          resolve({
            blob: new Blob(chunks, { type: recorder.mimeType }),
            duration: Math.min(seconds, (performance.now() - started) / 1000),
          });
      };
    },
  );
  void result.catch(() => {});
  const abort = () => {
    if (recorder.state !== "inactive") recorder.stop();
  };
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) throw new DOMException("Скасовано", "AbortError");
  await onStart?.();
  signal.throwIfAborted();
  started = performance.now();
  recorder.start(200);
  interval = setInterval(
    () =>
      onProgress(Math.min(1, (performance.now() - started) / 1000 / seconds)),
    60,
  );
  try {
    await pause(seconds * 1000 - (performance.now() - started), signal);
  } catch (error) {
    if (!signal.aborted) {
      recorder.onstop = null;
      clearInterval(interval!);
      signal.removeEventListener("abort", abort);
      if (recorder.state !== "inactive") recorder.stop();
      throw error;
    }
  }
  if (recorder.state !== "inactive") recorder.stop();
  return result;
}
export function wav(buffer: AudioBuffer, start = 0, end = buffer.duration) {
  const from = Math.floor(start * buffer.sampleRate),
    length = Math.max(
      0,
      Math.min(
        buffer.length - from,
        Math.floor((end - start) * buffer.sampleRate),
      ),
    );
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
  const samples = Array.from({ length: channels }, (_, c) =>
    buffer.getChannelData(c),
  );
  for (let i = 0; i < length; i++)
    for (let c = 0; c < channels; c++) {
      const x = Math.max(-1, Math.min(1, samples[c][from + i] || 0));
      view.setInt16(
        44 + (i * channels + c) * 2,
        x < 0 ? x * 32768 : x * 32767,
        true,
      );
    }
  return new Blob([data], { type: "audio/wav" });
}
export async function mixedAudio(
  session: Session,
  backgroundGain = 0.5,
  signal?: AbortSignal,
) {
  const scene = session.snapshot;
  const context = new OfflineAudioContext(
    2,
    Math.ceil(scene.duration * 44100),
    44100,
  );
  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = -15;
  compressor.ratio.value = 4;
  compressor.connect(context.destination);
  for (const line of scene.lines) {
    signal?.throwIfAborted();
    const selected = session.states.find((s) => s.line_id === line.id)?.take_id;
    const take = session.takes.find((t) => t.id === selected);
    if (!take) continue;
    const response = await fetch(`/api/media/${take.media_id}`, { signal });
    if (!response.ok) throw new Error("Не вдалося завантажити один із дублів.");
    const buffer = await context.decodeAudioData(await response.arrayBuffer());
    const source = context.createBufferSource();
    source.buffer = buffer;
    const samples = buffer.getChannelData(0);
    let sum = 0;
    for (let i = 0; i < samples.length; i += 8) sum += samples[i] * samples[i];
    const rms = Math.sqrt(sum / Math.max(1, samples.length / 8));
    const gain = context.createGain();
    const targetGain = rms > 0.002 ? Math.min(3, Math.max(0.3, 0.12 / rms)) : 1;
    gain.gain.value = targetGain;
    const highpass = context.createBiquadFilter();
    highpass.type = "highpass";
    highpass.frequency.value = 75;
    source.connect(highpass).connect(gain).connect(compressor);
    const duration = Math.min(buffer.duration, line.end - line.start);
    gain.gain.setValueAtTime(0, line.start);
    gain.gain.linearRampToValueAtTime(targetGain, line.start + 0.015);
    gain.gain.setValueAtTime(
      targetGain,
      line.start + Math.max(0.015, duration - 0.025),
    );
    gain.gain.linearRampToValueAtTime(0, line.start + duration);
    source.start(line.start, 0, duration);
  }
  if (scene.background && backgroundGain > 0) {
    const response = await fetch(scene.background, { signal });
    if (!response.ok) throw new Error("Не вдалося завантажити фонову доріжку.");
    const buffer = await context.decodeAudioData(await response.arrayBuffer());
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const gain = context.createGain();
    gain.gain.value = backgroundGain;
    source.connect(gain).connect(compressor);
    source.start(0);
    source.stop(scene.duration);
  }
  return context.startRendering();
}
export async function renderVideo(
  session: Session,
  mix: AudioBuffer,
  onProgress: (p: number) => void,
  signal: AbortSignal,
) {
  const mime = supportedMime(true);
  if (!mime)
    throw new Error(
      "Експорт відео недоступний у цьому браузері. Завантаж WAV або відкрий Chrome / Edge.",
    );
  const scene = session.snapshot;
  const video = document.createElement("video");
  video.crossOrigin = "anonymous";
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = scene.video;
  const context = new AudioContext();
  await context.resume();
  let capture: MediaStream | undefined;
  let frame = 0;
  let recorder: MediaRecorder | undefined;
  try {
    await seek(video, scene.offset);
    signal.throwIfAborted();
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(1280, video.videoWidth || 854);
    canvas.height = Math.round(
      (canvas.width * (video.videoHeight || 480)) / (video.videoWidth || 854),
    );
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
      videoBitsPerSecond: Math.min(
        1800000,
        Math.floor((21 * 1024 * 1024 * 8) / scene.duration) - 128000,
      ),
      audioBitsPerSecond: 96000,
    });
    const completed = new Promise<Blob>((resolve, reject) => {
      recorder!.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      recorder!.onerror = () => reject(new Error("Помилка кодування відео."));
      recorder!.onstop = () =>
        signal.aborted
          ? reject(new DOMException("Скасовано", "AbortError"))
          : resolve(new Blob(chunks, { type: mime }));
    });
    void completed.catch(() => {});
    const draw = () => {
      drawing.drawImage(video, 0, 0, canvas.width, canvas.height);
      drawing.fillStyle = "#0009";
      drawing.fillRect(0, canvas.height - 35, canvas.width, 35);
      drawing.fillStyle = "white";
      drawing.font = `${Math.max(11, canvas.width / 80)}px sans-serif`;
      drawing.fillText("Made with DubRoom", 14, canvas.height - 12);
      if (scene.license.includes("Blender")) {
        drawing.textAlign = "right";
        drawing.fillText(
          "Blender Foundation · CC BY 3.0 · creative adaptation",
          canvas.width - 14,
          canvas.height - 12,
        );
        drawing.textAlign = "left";
      }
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
          "Експорт зупинено: вкладка стала неактивною. Повтори експорт і залиш її видимою.",
        );
      onProgress(
        Math.min(0.99, (performance.now() - began) / scene.duration / 1000),
      );
      await pause(80);
      if (video.error) throw new Error("Помилка відео під час експорту.");
      if (video.readyState < 3)
        throw new Error(
          "Відео буферизується. Дочекайся завантаження й повтори експорт.",
        );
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
  lineId: string;
  blob: Blob;
  duration: number;
};
async function pendingDb() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("dubroom-pending-audio", 1);
    req.onupgradeneeded = () =>
      req.result.createObjectStore("takes", { keyPath: "id" });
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
export async function pendingList(sessionId: string) {
  const db = await pendingDb();
  try {
    return await new Promise<PendingTake[]>((resolve, reject) => {
      const r = db.transaction("takes").objectStore("takes").getAll();
      r.onsuccess = () =>
        resolve(r.result.filter((t) => t.sessionId === sessionId));
      r.onerror = () => reject(r.error);
    });
  } finally {
    db.close();
  }
}
