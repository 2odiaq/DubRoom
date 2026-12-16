"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { clamp, type Interval } from "@/lib/editor";
import { playEditorPreview, scrub } from "@/lib/editor-playback";

export function useEditorPlayer(
  offset: number,
  duration: number,
  reference: string | undefined,
  onError: (message: string) => void,
) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const voice = useRef<HTMLAudioElement | undefined>(undefined);
  const cursor = useRef(0);
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState<"scene" | "selection" | null>(null);
  const [ready, setReady] = useState(false);
  const [catalogSource, setCatalogSource] = useState("");
  const cancelPlay = useRef<(() => number) | null>(null);
  const cancelScrub = useRef<(() => void) | null>(null);
  const selection = useRef<Interval | undefined>(undefined);
  const repeat = useRef(false);
  const [loop, setLoop] = useState(false);

  const move = useCallback((at: number) => {
    cursor.current = at;
    setPosition(at);
  }, []);

  const stop = useCallback(() => {
    if (!cancelPlay.current) return;
    // Capture the actual pause time, even between two React updates.
    move(cancelPlay.current());
    cancelPlay.current = null;
    setPlaying(null);
  }, [move]);

  const jump = useCallback(
    (at: number) => {
      stop();
      selection.current = undefined;
      cancelScrub.current?.();
      const next = clamp(at, 0, duration);
      move(next);
      const video = videoRef.current;
      if (video) cancelScrub.current = scrub(video, offset + next);
    },
    [duration, offset, stop, move],
  );

  useEffect(() => () => {
    cancelPlay.current?.();
    cancelScrub.current?.();
  }, []);

  // Keep the decoded reference across pauses and loops, release it on source change.
  useEffect(() => () => {
    const audio = voice.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      voice.current = undefined;
    }
  }, [reference]);

  useEffect(() => {
    const video = videoRef.current;
    if (video && video.readyState >= 1) jump(0);
  }, [jump]);

  function onReady(loaded: boolean) {
    setReady(loaded);
    setCatalogSource(loaded ? videoRef.current?.currentSrc || "" : "");
    if (loaded) jump(cursor.current);
    else stop();
  }

  function play(range?: Interval) {
    const video = videoRef.current;
    if (!video || !ready) return;
    const mode = range ? "selection" : "scene";
    stop();
    if (mode === playing) return;
    cancelScrub.current?.();
    onError("");
    if (reference) voice.current ??= new Audio(reference);
    const paused = selection.current;
    const resumeLine = range && paused?.start === range.start && paused.end === range.end;
    const end = range?.end ?? duration;
    const start = range && !resumeLine ? range.start : cursor.current >= end - 0.005 ? range?.start ?? 0 : cursor.current;
    selection.current = range;
    setPlaying(mode);
    cancelPlay.current = playEditorPreview({
      video,
      voice: reference ? voice.current : undefined,
      offset,
      start,
      end,
      loopStart: () => repeat.current ? range?.start : undefined,
      onPosition: move,
      onStop(error) {
        cancelPlay.current = null;
        selection.current = undefined;
        setPlaying(null);
        if (error) onError(error);
      },
    });
  }

  function toggleLoop() {
    repeat.current = !repeat.current;
    setLoop(repeat.current);
  }
  return { videoRef, position, playing, ready, onReady, catalogSource, play, jump, stop, loop, toggleLoop };
}
