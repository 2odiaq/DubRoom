import { seek } from "./audio";
import { clamp, trackAudioDrift } from "./editor";

type Preview = {
  video: HTMLVideoElement;
  voice?: HTMLAudioElement;
  offset: number;
  start: number;
  end: number;
  loopStart: () => number | undefined;
  onPosition: (time: number) => void;
  onStop: (error?: string) => void;
};

// A drag may produce dozens of targets before the decoder finishes one seek.
// While paused, decode at most one frame at a time and keep only the latest target.
export function scrub(video: HTMLVideoElement, target: number) {
  const update = () => {
    if (video.seeking) {
      video.addEventListener("seeked", update, { once: true });
    } else if (video.readyState >= 1 && Math.abs(video.currentTime - target) >= 0.001) {
      video.currentTime = target;
    }
  };
  update();
  return () => video.removeEventListener("seeked", update);
}

// The picture is the only clock. Every run owns its events, seeks and animation
// frame until the user pauses, scrubs, switches tracks or leaves the editor.
export function playEditorPreview({
  video, voice, offset, start, end, loopStart, onPosition, onStop,
}: Preview) {
  const controller = new AbortController();
  const { signal } = controller;
  let frame = 0;
  let running = false;
  let waiting = false;
  let position = start;
  let sampledAt = 0;
  let lastMotion = 0;
  let lastPicture = start;
  let lastQuality: VideoPlaybackQuality | undefined;
  let lastUpdate = 0;
  let needsSync = trackAudioDrift();
  let retryAt: number | undefined;

  function validTime(at: number, now: number) {
    // A transient end timestamp during a seek is not the end of the scene.
    const elapsed = (now - sampledAt) / 1000;
    return at >= position - 0.1 && at <= position + elapsed + 0.2;
  }

  function cancel() {
    controller.abort();
    cancelAnimationFrame(frame);
    video.pause();
    holdVoice();
    const at = video.currentTime - offset;
    if (running && !video.seeking && validTime(at, performance.now())) position = clamp(at, 0, end);
    return position;
  }

  function stop(error?: string) {
    if (signal.aborted) return;
    onPosition(cancel());
    onStop(error);
  }

  function fail() {
    stop("Could not play this track.");
  }

  function holdVoice() {
    waiting = true;
    if (voice) {
      voice.pause();
      if (voice.playbackRate !== 1) voice.playbackRate = 1;
    }
  }

  function followVideo() {
    if (!running || video.paused || video.seeking || video.readyState < 3 ||
        !validTime(video.currentTime - offset, performance.now())) return;
    waiting = false;
    lastMotion = performance.now();
    if (!voice || !voice.paused || video.currentTime >= voice.duration) return;
    if (Math.abs(voice.currentTime - video.currentTime) > 0.05) voice.currentTime = video.currentTime;
    void voice.play().catch((error) => {
      // A buffering event can interrupt a pending play() without a media error.
      if (error?.name !== "AbortError") fail();
    });
  }

  function recover(at = position) {
    // Retry a bad seek once. Never advance the cursor to a bogus end or spin
    // forever if the browser cannot decode this position.
    position = at;
    if (retryAt !== undefined && position - retryAt < 1) {
      running = false;
      stop("Could not seek to the selected frame.");
      return;
    }
    retryAt = position;
    void begin(position);
  }

  function update() {
    if (!running || signal.aborted) return;
    const now = performance.now();
    const at = video.currentTime - offset;
    if (!validTime(at, now) || (video.ended && at < end - 0.05)) return recover();
    if (video.seeking) return;
    if (at >= end - 0.005 || video.ended) {
      const restart = loopStart();
      if (restart !== undefined) {
        retryAt = undefined;
        void begin(restart);
      } else {
        running = false;
        position = end;
        stop();
      }
      return;
    }
    if (video.paused) return stop();
    // Some decoders stall without firing waiting. Stop the separate voice
    // promptly and let a moving video clock bring it back into sync.
    if (at !== position) {
      lastMotion = now;
      if (!waiting && voice?.paused) followVideo();
    } else if (!waiting && now - lastMotion > 200) {
      voice?.pause();
      if (now - lastMotion > 1500 && video.readyState >= 3) return recover();
    }
    position = clamp(at, 0, end);
    sampledAt = now;
    if (now - lastUpdate < 32) return;
    lastUpdate = now;
    // An audio clock can advance even when all video frames are being dropped.
    // Allow sparse/still video and throttled background tabs.
    const quality = video.getVideoPlaybackQuality?.();
    if (!quality || !lastQuality || video.ownerDocument?.hidden || waiting ||
        quality.totalVideoFrames - lastQuality.totalVideoFrames >
        quality.droppedVideoFrames - lastQuality.droppedVideoFrames) {
      lastQuality = quality;
      lastPicture = position;
    } else if (position - lastPicture > 0.75 && quality.droppedVideoFrames > lastQuality.droppedVideoFrames) {
      return recover(lastPicture);
    }
    onPosition(position);
    if (voice && !waiting) {
      const active = !voice.paused && !voice.seeking && !voice.ended &&
        voice.readyState >= 3 && video.readyState >= 3;
      const drift = active ? voice.currentTime - video.currentTime : 0;
      // Firefox can take longer to seek an MP3 than the drift being corrected.
      // Ease small differences out without skipping speech or repeating words.
      if ((voice.playbackRate > 1 && drift >= -0.04) || (voice.playbackRate < 1 && drift <= 0.04)) {
        voice.playbackRate = 1;
      }
      if (needsSync(now, drift)) {
        if (Math.abs(drift) > 0.3) {
          voice.playbackRate = 1;
          voice.currentTime = video.currentTime;
        } else if (voice.playbackRate === 1) {
          voice.playbackRate = drift < 0 ? 1.05 : 0.95;
        }
      }
    }
  }

  function tick() {
    update();
    if (running && !signal.aborted) frame = requestAnimationFrame(tick);
  }

  async function begin(at: number) {
    running = false;
    cancelAnimationFrame(frame);
    video.pause();
    holdVoice();
    needsSync = trackAudioDrift();
    position = at;
    onPosition(at);
    try {
      const target = offset + at;
      if (retryAt === at && !video.seeking) video.currentTime = target;
      await Promise.all([seek(video, target, signal), voice && seek(voice, target, signal)]);
      if (signal.aborted) return;
      if (Math.abs(video.currentTime - target) > 0.1 || video.ended) return recover();
      lastQuality = video.getVideoPlaybackQuality?.();
      lastPicture = at;
      lastMotion = sampledAt = performance.now();
      await video.play();
      if (signal.aborted) return;
      running = true;
      update();
      if (!running || signal.aborted) return;
      followVideo();
      frame = requestAnimationFrame(tick);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") stop();
      else fail();
    }
  }

  video.addEventListener("error", fail, { signal });
  voice?.addEventListener("error", fail, { signal });
  video.addEventListener("waiting", holdVoice, { signal });
  video.addEventListener("seeking", holdVoice, { signal });
  video.addEventListener("playing", followVideo, { signal });
  video.addEventListener("pause", update, { signal });
  video.addEventListener("ended", update, { signal });
  video.addEventListener("timeupdate", update, { signal });
  video.muted = !!voice;
  void begin(start);
  return cancel;
}
