import {
  AudioBufferSource,
  BufferTarget,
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
import type { Scene } from "./types";

const maxFileBytes = 25 * 1024 * 1024;
const audioBitrate = 96_000;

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
  mix: AudioBuffer,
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
    const bitrate = Math.min(
      2_500_000,
      Math.floor((maxFileBytes * 0.8 * 8) / scene.duration) - audioBitrate,
    );
    const quality = new Quality({ bitrate, bitrateMode: "constant" });
    let videoCodec: VideoCodec = "avc";
    let audioCodec: AudioCodec = "aac";
    const videoOptions = { width, height, quality };
    const audioOptions = {
      numberOfChannels: mix.numberOfChannels,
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

    const format = videoCodec === "avc" ? new Mp4OutputFormat() : new WebMOutputFormat();
    const output = new Output({ format, target: new BufferTarget() });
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
    output.addVideoTrack(video);
    output.addAudioTrack(audio);
    async function encodeFrames() {
      const sink = new CanvasSink(track!, { width, height, fit: "fill", poolSize: 1 });
      // Keep the current picture on the output canvas until the next timestamp
      // is known. This preserves VFR timing and trims both ends of the scene.
      let currentTime: number | null = null;
      for await (const frame of sink.canvases(scene.offset, scene.offset + scene.duration)) {
        signal.throwIfAborted();
        const next = Math.max(0, frame.timestamp - scene.offset);
        if (currentTime !== null && next > currentTime) {
          await video.add(currentTime, next - currentTime);
          onProgress(next / scene.duration);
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
      await Promise.all([
        encodeFrames(),
        audio.add(clipAudio(mix, scene.duration)).then(() => audio.close()),
      ]);
      signal.throwIfAborted();
      await output.finalize();
      signal.throwIfAborted();
      const blob = new Blob([output.target.buffer!], { type: format.mimeType });
      onProgress(1);
      return blob;
    } finally {
      if (output.state === "started") await output.cancel();
    }
  } catch (error) {
    signal.throwIfAborted();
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
