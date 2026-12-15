import {
  AudioBufferSource,
  StreamTarget,
  EncodedVideoPacketSource,
  EncodedPacketSink,
  CanvasSink,
  CanvasSource,
  Input,
  MP4,
  WEBM,
  QTFF,
  Mp4OutputFormat,
  WebMOutputFormat,
  Output,
  Quality,
  UrlSource,
  UnsupportedInputFormatError,
  canEncodeAudio,
  canEncodeVideo,
  type AudioCodec,
  type VideoCodec,
} from "mediabunny";
import type { Mix } from "./mixer";
import type { Scene } from "./types";

const audioBitrate = 128_000;

function clipAudio(mix: AudioBuffer, seconds: number) {
  const length = Math.min(mix.length, Math.ceil(seconds * mix.sampleRate));
  if (length === mix.length) return mix;
  const clipped = new AudioBuffer({
    length,
    sampleRate: mix.sampleRate,
    numberOfChannels: mix.numberOfChannels,
  });
  for (let channel = 0; channel < mix.numberOfChannels; channel++) {
    clipped.getChannelData(channel).set(mix.getChannelData(channel).subarray(0, length));
  }
  return clipped;
}

export async function renderTimeline(
  scene: Scene,
  mix: Mix,
  drawFrame: (context: CanvasRenderingContext2D, frame: CanvasImageSource, license: string) => void,
  onProgress: (progress: number) => void,
  signal: AbortSignal,
): Promise<Blob | null> {
  signal.throwIfAborted();
  const input = new Input({
    formats: [MP4, WEBM, QTFF],
    source: new UrlSource(new URL(scene.video, document.baseURI).href, {
      getRetryDelay: (attempts) => (attempts < 2 ? 1 : null),
    }),
  });
  let encoding = false;
  const abortReads = () => input.dispose();
  signal.addEventListener("abort", abortReads, { once: true });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) return null;
    const [displayWidth, displayHeight] = await Promise.all([
      track.getDisplayWidth(),
      track.getDisplayHeight(),
    ]);
    const scale = Math.min(1, 1280 / Math.max(displayWidth, displayHeight));
    const width = Math.max(2, 2 * Math.round((displayWidth * scale) / 2));
    const height = Math.max(2, 2 * Math.round((displayHeight * scale) / 2));
    const bitrate = 3_000_000;
    const quality = new Quality({ bitrate, bitrateMode: "constant" });
    let videoCodec: VideoCodec = "avc";
    let audioCodec: AudioCodec = "aac";
    const videoOptions = { width, height, quality };
    const audioOptions = {
      numberOfChannels: mix instanceof AudioBuffer ? mix.numberOfChannels : 2,
      sampleRate: 48_000,
      bitrate: audioBitrate,
    };
    if (
      !(await canEncodeVideo(videoCodec, videoOptions)) ||
      !(await canEncodeAudio(audioCodec, audioOptions))
    ) {
      videoCodec = "vp8";
      audioCodec = "opus";
      if (
        !(await canEncodeVideo(videoCodec, videoOptions)) ||
        !(await canEncodeAudio(audioCodec, audioOptions))
      )
        return null;
    }

    const format = videoCodec === "avc" ? new Mp4OutputFormat({ fastStart: false }) : new WebMOutputFormat();
    // Blob slices let the muxer patch headers without a second file-sized
    // ArrayBuffer. The browser may spool large blobs to disk.
    let file = new Blob();
    const target = new StreamTarget(
      new WritableStream({
        write({ position, data }) {
          const padding = position > file.size ? new Uint8Array(position - file.size) : "";
          file = new Blob([file.slice(0, position), padding, data, file.slice(position + data.byteLength)]);
        },
      }),
      { chunked: true, chunkSize: 4 * 1024 * 1024 },
    );
    const output = new Output({ format, target });
    // Preserve the original pixels on full, untrimmed user clips when the
    // target container supports their codec. Only the new audio is encoded.
    const codec = await track.getCodec();
    const copy =
      !scene.license.includes("Blender") &&
      !scene.offset &&
      codec === videoCodec &&
      !(await track.getRotation()) &&
      Math.abs(((await track.getDurationFromMetadata()) ?? 0) - scene.duration) < 0.05;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const drawing = canvas.getContext("2d", { alpha: false })!;
    const video = new CanvasSource(canvas, { codec: videoCodec, quality });
    const audio = new AudioBufferSource({
      codec: audioCodec,
      bitrate: audioBitrate,
      transform: { sampleRate: 48_000 },
    });
    const passthrough = copy ? new EncodedVideoPacketSource(videoCodec) : null;
    output.addVideoTrack(passthrough ?? video);
    output.addAudioTrack(audio);
    let videoTime = 0;
    let audioTime = 0;
    function progress(position: number) {
      videoTime = Math.max(position, videoTime);
      onProgress(Math.min(0.99, (videoTime + audioTime) / (2 * scene.duration)));
    }
    async function encodeFrames() {
      if (passthrough) {
        const sink = new EncodedPacketSink(track!);
        const decoderConfig = await track!.getDecoderConfig();
        let first = true;
        for await (const packet of sink.packets()) {
          signal.throwIfAborted();
          await passthrough.add(packet, first && decoderConfig ? { decoderConfig } : undefined);
          first = false;
          progress(packet.timestamp);
        }
        passthrough.close();
        return;
      }
      const sink = new CanvasSink(track!, { width, height, fit: "fill", poolSize: 1 });
      // Keep the current picture on the output canvas until the next timestamp
      // is known. This preserves VFR timing and trims both ends of the scene.
      let currentTime: number | null = null;
      for await (const frame of sink.canvases(scene.offset, scene.offset + scene.duration)) {
        signal.throwIfAborted();
        const next = Math.max(0, frame.timestamp - scene.offset);
        if (currentTime !== null && next > currentTime) {
          await video.add(currentTime, next - currentTime);
          progress(next);
        }
        drawFrame(drawing, frame.canvas, scene.license);
        currentTime = currentTime === null ? 0 : next;
      }
      signal.throwIfAborted();
      if (currentTime === null) throw new Error("There are no video frames in the selected clip.");
      await video.add(currentTime, scene.duration - currentTime);
      video.close();
    }
    try {
      await output.start();
      encoding = true;
      await Promise.all([
        encodeFrames(),
        (async () => {
          if (mix instanceof AudioBuffer) {
            await audio.add(clipAudio(mix, scene.duration));
            audioTime = scene.duration;
          } else
            for await (const block of mix) {
              signal.throwIfAborted();
              await audio.add(block);
              audioTime += block.duration;
              progress(videoTime);
            }
          audio.close();
        })(),
      ]);
      signal.throwIfAborted();
      await output.finalize();
      signal.throwIfAborted();
      const blob = file.slice(0, file.size, format.mimeType);
      onProgress(1);
      return blob;
    } finally {
      if (output.state === "started") await output.cancel();
    }
  } catch (error) {
    signal.throwIfAborted();
    // A streaming mix can only be consumed once.
    if (encoding && !(mix instanceof AudioBuffer)) throw error;
    if (
      error instanceof UnsupportedInputFormatError ||
      (error instanceof DOMException && error.name === "NotSupportedError")
    )
      return null;
    throw error;
  } finally {
    signal.removeEventListener("abort", abortReads);
    input.dispose();
  }
}
