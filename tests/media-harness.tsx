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
  const [status, setStatus] = useState("Ready. Synthetic media only; no microphone access.");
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
      const recorded = await recordAudio(destination.stream, 2, abort.signal, () => {});
      oscillator.stop();
      const decoded = await ctx.decodeAudioData(await recorded.blob.arrayBuffer());
      if (decoded.duration < 1.8)
        throw new Error(`Recording too short: ${decoded.duration}s, ${recorded.blob.size} bytes`);
      const backup = {
        id: crypto.randomUUID(),
        sessionId: "synthetic-check",
        lineId: "l0",
        blob: recorded.blob,
        duration: 2,
      };
      await pendingSave(backup);
      if (!(await pendingList(backup.sessionId)).some((x) => x.id === backup.id))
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
      // Separate test tones make accidental inclusion of the reference audible
      // and measurable, even if the overall track is loud enough to pass.
      const tone = (hz: number) => {
        const buffer = new AudioBuffer({ numberOfChannels: 1, sampleRate: 24000, length: 24000 * 30 });
        const channel = buffer.getChannelData(0);
        for (let i = 0; i < channel.length; i++) channel[i] = 0.1 * Math.sin((2 * Math.PI * hz * i) / 24000);
        const url = URL.createObjectURL(wav(buffer));
        urls.push(url);
        return url;
      };
      session.snapshot = { ...session.snapshot, background: tone(220), reference: tone(880) };
      function amplitude(buffer: AudioBuffer, hz: number, start = 1) {
        const data = buffer.getChannelData(0);
        let x = 0,
          y = 0;
        for (let i = 0; i < buffer.sampleRate; i++) {
          const value = data[buffer.sampleRate * start + i];
          const angle = (2 * Math.PI * hz * i) / buffer.sampleRate;
          x += value * Math.sin(angle);
          y += value * Math.cos(angle);
        }
        return (Math.hypot(x, y) * 2) / buffer.sampleRate;
      }
      const mix = await mixedAudio(session);
      if (
        amplitude(mix, 440) < 0.02 ||
        amplitude(mix, 220) < 0.01 ||
        amplitude(mix, 880) > 0.005 ||
        amplitude(mix, 220, 25) < 0.01 ||
        amplitude(mix, 440, 25) > 0.005
      )
        throw new Error("Missing voice, background or unwanted reference in mix");
      const muted = await mixedAudio(
        { ...session, snapshot: { ...session.snapshot, duration: 3 } },
        0,
        abort.signal,
        { level: 0, echo: 0.5 },
      );
      if (muted.getChannelData(0).some((sample) => Math.abs(sample) > 1e-5))
        throw new Error("Voice level did not mute the processed recording");
      const wet = await mixedAudio(
        { ...session, snapshot: { ...session.snapshot, duration: 3 } },
        0,
        abort.signal,
        { level: 1, echo: 0.5 },
      );
      if (
        amplitude(wet, 440, 1) < 0.01 ||
        !wet
          .getChannelData(0)
          .slice(Math.round(2.55 * wet.sampleRate))
          .some((sample) => Math.abs(sample) > 0.005)
      )
        throw new Error("Echo tail missing");

      const peak = mix.getChannelData(0).reduce((p, v) => Math.max(p, Math.abs(v)), 0);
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
      const exportedAudio = await ctx.decodeAudioData(await exported.arrayBuffer());
      if (exportedAudio.duration < 2.3 || !exportedAudio.getChannelData(0).some((v) => Math.abs(v) > 0.01))
        throw new Error(
          `Video has missing or truncated audio: ${exportedAudio.duration}s; peak ${exportedAudio.getChannelData(0).reduce((p, v) => Math.max(p, Math.abs(v)), 0)}`,
        );
      if (
        amplitude(exportedAudio, 440) < 0.01 ||
        amplitude(exportedAudio, 220) < 0.005 ||
        amplitude(exportedAudio, 880) > 0.008
      )
        throw new Error("Exported video has the wrong audio mix");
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
