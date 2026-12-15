import type { Session } from "./types";

export type VoiceSettings = { level: number; echo: number };
export const defaultVoice = { level: 1, echo: 0 };
const delay = 0.18;
const rate = 48000;

// Read only the interval used by this line or mix block. The browser's
// native decoder also handles MediaRecorder files with missing seek tables.
export async function audioWindow(
  url: string,
  start: number,
  duration: number,
  signal?: AbortSignal,
  smallFile = false,
): Promise<AudioBuffer> {
  signal?.throwIfAborted();
  if (!smallFile && typeof AudioDecoder !== "undefined") {
    const { Input, UrlSource, ALL_FORMATS, AudioBufferSink } = await import("mediabunny");
    const input = new Input({
      source: new UrlSource(new URL(url, document.baseURI).href, {
        maxCacheSize: 4 * 1024 * 1024,
        getRetryDelay: () => null,
      }),
      formats: ALL_FORMATS,
    });
    let silent = false;
    const dispose = () => input.dispose();
    signal?.addEventListener("abort", dispose, { once: true });
    try {
      const track = await input.getPrimaryAudioTrack();
      if (!track) {
        silent = true;
        throw new Error("Could not play this track.");
      }
      if (await track.canDecode()) {
        const sink = new AudioBufferSink(track);
        let result: AudioBuffer | undefined;
        for await (const { buffer, timestamp } of sink.buffers(start, start + duration)) {
          signal?.throwIfAborted();
          const sampleRate = buffer.sampleRate;
          result ??= new AudioBuffer({
            numberOfChannels: Math.min(2, buffer.numberOfChannels),
            sampleRate,
            length: Math.ceil(sampleRate * duration),
          });
          const index = Math.round((timestamp - start) * sampleRate);
          if (index >= result.length) break;
          for (let c = 0; c < result.numberOfChannels; c++) {
            result.copyToChannel(
              buffer.getChannelData(c).subarray(Math.max(0, -index)),
              c,
              Math.max(0, index),
            );
          }
        }
        // A shorter stem should end in silence, never repeat previous dialogue.
        return result ?? new AudioBuffer({ length: 1, sampleRate: rate });
      }
    } catch (e) {
      signal?.throwIfAborted();
      if (silent || e instanceof RangeError) throw e;
    } finally {
      signal?.removeEventListener("abort", dispose);
      input.dispose();
    }
  }
  signal?.throwIfAborted();
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error("Could not play this track.");
  const decoder = new OfflineAudioContext(1, 1, rate);
  const buffer = await decoder.decodeAudioData(await response.arrayBuffer());
  signal?.throwIfAborted();
  if (!start && buffer.duration <= duration) return buffer;
  const from = Math.round(start * rate);
  const clipped = new AudioBuffer({
    numberOfChannels: buffer.numberOfChannels,
    sampleRate: rate,
    length: Math.max(1, Math.min(buffer.length - from, Math.ceil(rate * duration))),
  });
  for (let c = 0; c < buffer.numberOfChannels; c++)
    clipped.copyToChannel(buffer.getChannelData(c).subarray(from), c);
  return clipped;
}

export function voiceSource(
  context: BaseAudioContext,
  buffer: AudioBuffer,
  output: AudioNode,
  settings: VoiceSettings,
  at: number,
  fadeIn = true,
  fadeOut = true,
) {
  const source = context.createBufferSource();
  source.buffer = buffer;
  const samples = buffer.getChannelData(0);
  let sum = 0;
  for (let i = 0; i < samples.length; i += 8) sum += samples[i] ** 2;
  const rms = Math.sqrt(sum / Math.ceil(samples.length / 8));
  const level = settings.level * (rms > 0.002 ? Math.min(3, Math.max(0.3, 0.12 / rms)) : 1);
  const high = context.createBiquadFilter();
  high.type = "highpass";
  high.frequency.value = 75;
  const gain = context.createGain();
  const fade = Math.min(0.015, buffer.duration / 3);
  gain.gain.setValueAtTime(fadeIn ? 0 : level, at);
  gain.gain.linearRampToValueAtTime(level, at + fade);
  if (fadeOut) {
    gain.gain.setValueAtTime(level, at + buffer.duration - fade);
    gain.gain.linearRampToValueAtTime(0, at + buffer.duration);
  }
  source.connect(high).connect(gain).connect(output);
  if (settings.echo) {
    const echo = context.createDelay();
    echo.delayTime.value = delay;
    const wet = context.createGain();
    wet.gain.value = settings.echo;
    gain.connect(echo).connect(wet).connect(output);
  }
  source.start(at);
  return source;
}

export type Mix = AudioBuffer | AsyncIterable<AudioBuffer>;

// Use a short preroll so echoes and the dynamics processor carry over across
// block boundaries. Never include the reference stem or the video's soundtrack.
export async function* mixBlocks(
  session: Session,
  backgroundGain = 0.5,
  signal?: AbortSignal,
  voice = defaultVoice,
) {
  const scene = session.snapshot;
  const selectedIds = new Map(session.states.map((state) => [state.line_id, state.take_id]));
  const takes = new Map(session.takes.map((take) => [take.id, take]));
  const total = Math.round(scene.duration * rate);
  const blockSize = 24 * rate;
  for (let first = 0; first < total; first += blockSize) {
    signal?.throwIfAborted();
    const last = Math.min(total, first + blockSize);
    const preroll = first > 0 ? rate / 2 : 0;
    const begin = (first - preroll) / rate;
    const end = last / rate;
    const ctx = new OfflineAudioContext(2, last - first + preroll, rate);
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -15;
    compressor.ratio.value = 4;
    compressor.connect(ctx.destination);
    const lines = scene.lines.filter((l) => l.start < end && l.end > begin && selectedIds.get(l.id));
    async function addLine(line: (typeof lines)[number]) {
      const take = takes.get(selectedIds.get(line.id)!);
      if (!take) throw new Error("Could not load one of the takes.");
      const start = Math.max(line.start, begin);
      const stop = Math.min(line.end, end);
      const buffer = await audioWindow(
        `/api/media/${take.media_id}`,
        start - line.start,
        stop - start,
        signal,
        line.end - line.start <= 60,
      );
      voiceSource(ctx, buffer, compressor, voice, start - begin, start === line.start, stop === line.end);
    }
    for (let i = 0; i < lines.length; i += 4) await Promise.all(lines.slice(i, i + 4).map(addLine));
    if (scene.background && backgroundGain > 0) {
      const source = ctx.createBufferSource();
      source.buffer = await audioWindow(scene.background, scene.offset + begin, end - begin, signal);
      const gain = ctx.createGain();
      gain.gain.value = backgroundGain;
      source.connect(gain).connect(compressor);
      source.start(0);
    }
    signal?.throwIfAborted();
    const rendered = await ctx.startRendering();
    signal?.throwIfAborted();
    // Keep sudden transients below full scale without reducing quieter lines.
    for (let c = 0; c < rendered.numberOfChannels; c++) {
      const samples = rendered.getChannelData(c);
      for (let i = 0; i < samples.length; i++) {
        const magnitude = Math.abs(samples[i]);
        if (magnitude > 0.85)
          samples[i] = Math.sign(samples[i]) * (0.85 + 0.1 * Math.tanh((magnitude - 0.85) * 10));
      }
    }
    if (!preroll) yield rendered;
    else {
      const part = new AudioBuffer({ numberOfChannels: 2, sampleRate: rate, length: last - first });
      for (let c = 0; c < 2; c++) part.copyToChannel(rendered.getChannelData(c).subarray(preroll), c);
      yield part;
    }
  }
}

export async function joinMix(blocks: AsyncIterable<AudioBuffer>, duration: number) {
  const result = new AudioBuffer({
    numberOfChannels: 2,
    length: Math.round(duration * rate),
    sampleRate: rate,
  });
  let offset = 0;
  for await (const part of blocks) {
    for (let c = 0; c < 2; c++) result.copyToChannel(part.getChannelData(c), c, offset);
    offset += part.length;
  }
  return result;
}
