"use client";

// Browser-only synthetic media test. Mount temporarily at /media-check during
// development; never requests microphone permission and never publishes data.
import { useState } from "react";
import {
  recordAudio,
  wav,
  renderVideo,
  mixedAudio,
  pendingSave,
  pendingList,
  pendingDelete,
  seek,
} from "../lib/audio";
import { catalogClipUrl } from "../lib/clip";
import { api } from "../lib/api-client";
import { scenes } from "../lib/scenes";
import type { Session } from "../lib/types";

export default function MediaHarness() {
  const [status, setStatus] = useState(
    "Ready. Synthetic media only; no microphone access.",
  );
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState("");
  async function run() {
    setRunning(true);
    if (result) URL.revokeObjectURL(result);
    setResult("");
    const ctx = new AudioContext();
    const abort = new AbortController();
    const urls: string[] = [];
    let syntheticStream: MediaStream | undefined;
    let raf = 0;
    try {
      await ctx.resume();
      const oscillator = ctx.createOscillator();
      oscillator.frequency.value = 440;
      const gain = ctx.createGain();
      gain.gain.value = 0.15;
      const destination = ctx.createMediaStreamDestination();
      oscillator.connect(gain).connect(destination);
      syntheticStream = destination.stream;
      oscillator.start();
      // Match the room's countdown: let the newly created audio graph warm up.
      await new Promise((resolve) => setTimeout(resolve, 1000));
      setStatus("Recording a generated tone…");
      const recorded = await recordAudio(
        destination.stream,
        2,
        abort.signal,
        () => {},
      );
      oscillator.stop();
      const decoded = await ctx.decodeAudioData(
        await recorded.blob.arrayBuffer(),
      );
      if (decoded.duration < 1.8)
        throw new Error(
          `Recording too short: ${decoded.duration}s, ${recorded.blob.size} bytes`,
        );
      const backup = {
        id: crypto.randomUUID(),
        sessionId: "synthetic-check",
        lineId: "l0",
        blob: recorded.blob,
        duration: 2,
      };
      await pendingSave(backup);
      if (
        !(await pendingList(backup.sessionId)).some((x) => x.id === backup.id)
      )
        throw new Error("Backup not persisted");
      await pendingDelete(backup.id);
      setStatus("Uploading the generated take and mixing…");
      const created = await api<{ session: Session; id: string }>("sessions", {
        templateId: scenes[0].id,
        solo: true,
      });
      const form = new FormData();
      form.set("id", crypto.randomUUID());
      form.set("lineId", created.session.snapshot.lines[0].id);
      form.set("duration", "2");
      form.set("file", recorded.blob, "synthetic.webm");
      await api(`sessions/${created.id}/takes`, form);
      const session = await api<Session>(`sessions/${created.id}`);
      const mix = await mixedAudio(session);
      const peak = mix
        .getChannelData(0)
        .reduce((p, v) => Math.max(p, Math.abs(v)), 0);
      if (peak < 0.01) throw new Error("Mix is silent");
      const wave = wav(mix);
      if ((await ctx.decodeAudioData(await wave.arrayBuffer())).duration < 29.9)
        throw new Error("WAV length mismatch");
      setStatus("Encoding video from a generated canvas…");
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      const drawing = canvas.getContext("2d")!;
      let n = 0;
      const paint = () => {
        drawing.fillStyle = "#292038";
        drawing.fillRect(0, 0, 640, 360);
        drawing.fillStyle = "#b695ef";
        drawing.fillRect(20 + (n++ % 400), 150, 90, 60);
        drawing.fillStyle = "white";
        drawing.font = "28px sans-serif";
        drawing.fillText("DubRoom synthetic media check", 30, 80);
        raf = requestAnimationFrame(paint);
      };
      paint();
      const stream = canvas.captureStream(30);
      const chunks: BlobPart[] = [];
      const rec = new MediaRecorder(stream, {
        mimeType: "video/webm;codecs=vp8",
      });
      const stopped = new Promise<Blob>((resolve) => {
        rec.ondataavailable = (e) => chunks.push(e.data);
        rec.onstop = () => resolve(new Blob(chunks, { type: rec.mimeType }));
      });
      rec.start(100);
      await new Promise((r) => setTimeout(r, 3500));
      rec.stop();
      const syntheticVideo = URL.createObjectURL(await stopped);
      urls.push(syntheticVideo);
      stream.getTracks().forEach((t) => t.stop());
      cancelAnimationFrame(raf);
      session.snapshot = {
        ...session.snapshot,
        duration: 2.5,
        offset: 0,
        video: syntheticVideo,
      };
      const exported = await renderVideo(session, mix, () => {}, abort.signal);
      if (exported.size < 10000) throw new Error("Export is empty");
      const exportedAudio = await ctx.decodeAudioData(
        await exported.arrayBuffer(),
      );
      if (
        exportedAudio.duration < 2.3 ||
        !exportedAudio.getChannelData(0).some((v) => Math.abs(v) > 0.01)
      )
        throw new Error(
          `Video has missing or truncated audio: ${exportedAudio.duration}s; peak ${exportedAudio.getChannelData(0).reduce((p, v) => Math.max(p, Math.abs(v)), 0)}`,
        );
      setStatus("Verifying export from the catalog video…");
      const clip = document.createElement("video");
      clip.muted = true;
      clip.preload = "auto";
      clip.src = await catalogClipUrl(scenes[0].video, abort.signal);
      urls.push(clip.src);
      await seek(clip, 25.5, abort.signal);
      if (Math.abs(clip.currentTime - 25.5) > 0.1) throw new Error("Catalog seeking reset to zero");
      session.snapshot = { ...session.snapshot, video: scenes[0].video, offset: scenes[0].offset };
      const catalogExport = await renderVideo(session, mix, () => {}, abort.signal);
      const catalogAudio = await ctx.decodeAudioData(await catalogExport.arrayBuffer());
      if (catalogAudio.duration < 2.3) throw new Error("Catalog export audio is truncated");
      const url = URL.createObjectURL(catalogExport);
      setResult(url);
      setStatus(
        `PASS: recording ${decoded.duration.toFixed(2)}s; IndexedDB backup; authenticated upload; normalized mix peak ${peak.toFixed(3)}; WAV ${wave.size} bytes; synthetic video ${exported.size} bytes / ${exportedAudio.duration.toFixed(2)}s audio; catalog video ${catalogExport.size} bytes / ${catalogAudio.duration.toFixed(2)}s audio.`,
      );
    } catch (e) {
      setStatus(`FAIL: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      cancelAnimationFrame(raf);
      urls.forEach((url) => URL.revokeObjectURL(url));
      syntheticStream?.getTracks().forEach((t) => t.stop());
      await ctx.close();
      setRunning(false);
    }
  }
  return (
    <main style={{ padding: 40 }}>
      <h1>DubRoom media verification</h1>
      <p role="status">{status}</p>
      <button onClick={run} disabled={running}>
        Run synthetic media test
      </button>
      {result && <video src={result} controls width={640} />}
    </main>
  );
}
