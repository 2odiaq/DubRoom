"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { seek } from "@/lib/audio";
import { clamp, trackAudioDrift, type Interval } from "@/lib/editor";

export function useEditorPlayer(
  offset: number,
  duration: number,
  reference: string | undefined,
  onError: (message: string) => void,
) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState<"scene" | "selection" | null>(null);
  const [ready, setReady] = useState(false);
  const [catalogSource, setCatalogSource] = useState("");
  const request = useRef<AbortController | null>(null);
  const repeat = useRef(false);
  const [loop, setLoop] = useState(false);
  const stop = useCallback(() => {
    request.current?.abort();
    request.current = null;
    setPlaying(null);
    videoRef.current?.pause();
  }, []);
  const jump = useCallback(
    (at: number) => {
      stop();
      const video = videoRef.current;
      const next = clamp(at, 0, duration);
      if (video && video.readyState >= 1) video.currentTime = offset + next;
      setPosition(next);
    },
    [duration, offset, stop],
  );

  useEffect(
    () => () => {
      request.current?.abort();
    },
    [],
  );
  useEffect(() => {
    const video = videoRef.current;
    if (video && video.readyState >= 1) jump(0);
  }, [offset, duration, jump]);

  function onReady(loaded: boolean) {
    setReady(loaded);
    setCatalogSource(loaded ? videoRef.current?.currentSrc || "" : "");
    if (loaded) jump(0);
  }

  async function play(range?: Interval) {
    const media = videoRef.current;
    if (!media || !ready) return;
    const video = media;
    const mode = range ? "selection" : "scene";
    stop();
    if (mode === playing) return;
    onError("");
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    const audio = reference ? new Audio(reference) : null;
    const from = range?.start ?? (position >= duration - 0.03 ? 0 : position);
    const end = range?.end ?? duration;
    video.muted = !!audio;
    setPosition(from);
    setPlaying(mode);
    let frame = 0;
    const finish = () => {
      cancelAnimationFrame(frame);
      video.pause();
      if (audio) {
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
      }
    };
    signal.addEventListener("abort", finish, { once: true });
    const failed = () => {
      if (signal.aborted) return;
      stop();
      onError("Could not play this track.");
    };
    video.addEventListener("error", failed, { signal });
    audio?.addEventListener("error", failed, { signal });
    // Keep the dialogue stem aligned to the picture when a range request stalls.
    if (audio) {
      video.addEventListener("waiting", () => audio.pause(), { signal });
      video.addEventListener(
        "playing",
        () => {
          if (!audio.ended && audio.paused) void audio.play().catch(failed);
        },
        { signal },
      );
    }
    let lastTick = 0;
    let needsSync = trackAudioDrift();
    function tick(now: number) {
      if (signal.aborted) return;
      const at = video.currentTime - offset;
      if (at >= end - 0.005 || video.ended) {
        if (range && repeat.current) {
          void start(range.start).catch(failed);
        } else {
          jump(end);
        }
        return;
      }
      if (now - lastTick >= 32) {
        lastTick = now;
        setPosition(clamp(at, 0, duration));
        if (audio) {
          const running = !audio.paused && !audio.seeking && !audio.ended &&
            audio.readyState >= 3 && video.readyState >= 3 && !video.seeking;
          if (needsSync(now, running ? audio.currentTime - video.currentTime : 0))
            audio.currentTime = video.currentTime;
        }
      }
      frame = requestAnimationFrame(tick);
    }
    async function start(at: number) {
      needsSync = trackAudioDrift();
      video.pause();
      audio?.pause();
      await Promise.all([seek(video, offset + at, signal), audio && seek(audio, offset + at, signal)]);
      signal.throwIfAborted();
      await Promise.all([video.play(), audio?.play()]);
      signal.throwIfAborted();
      frame = requestAnimationFrame(tick);
    }
    try {
      await start(from);
    } catch {
      failed();
    }
  }
  function toggleLoop() {
    repeat.current = !repeat.current;
    setLoop(repeat.current);
  }
  return { videoRef, position, playing, ready, onReady, catalogSource, play, jump, stop, loop, toggleLoop };
}
