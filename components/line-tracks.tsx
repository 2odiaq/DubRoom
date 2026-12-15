"use client";
import { useEffect, useRef, useState, type RefObject } from "react";
import { Play, Square, AudioLines, SlidersHorizontal, Headphones } from "lucide-react";
import { useLocale } from "@/lib/locale";
import { audioWindow, voiceSource, type VoiceSettings } from "@/lib/mixer";
import { Button } from "./ui/button";
import type { Scene, Line } from "@/lib/types";
import { pause, seek } from "@/lib/audio";

type Listen = "original" | "take" | "both";
type Clip = { key: string; buffer: AudioBuffer | null };

function useClip(url: string | undefined, start: number, duration: number, small: boolean) {
  const [clip, setClip] = useState<Clip>();
  const key = JSON.stringify([url, start, duration]);
  useEffect(() => {
    if (!url) return;
    const request = new AbortController();
    const { signal } = request;
    audioWindow(url, start, duration, signal, small)
      .then((buffer) => {
        if (!signal.aborted) setClip({ key, buffer });
      })
      .catch(() => {
        if (!signal.aborted) setClip({ key, buffer: null });
      });
    return () => request.abort();
  }, [key, url, start, duration, small]);
  return clip?.key === key ? clip.buffer : undefined;
}

function Wave({ buffer }: { buffer: AudioBuffer }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const target = canvas.current!;
    const ctx = target.getContext("2d")!;
    const samples = buffer.getChannelData(0);
    const paint = () => {
      const bins = Math.max(1, Math.floor(target.clientWidth / 3));
      const peaks = new Float32Array(bins);
      let max = 0.0001;
      for (let i = 0; i < samples.length; i++) {
        const bin = Math.floor((i * bins) / samples.length);
        peaks[bin] = Math.max(peaks[bin], Math.abs(samples[i]));
        max = Math.max(max, peaks[bin]);
      }
      target.width = bins * 6;
      target.height = 80;
      ctx.fillStyle = getComputedStyle(target).color;
      peaks.forEach((value, i) => {
        const height = Math.max(2, (76 * value) / max);
        ctx.fillRect(i * 6, 40 - height / 2, 4, height);
      });
    };
    const observer = new ResizeObserver(paint);
    observer.observe(target);
    return () => observer.disconnect();
  }, [buffer]);
  return <canvas aria-hidden ref={canvas} />;
}

export function LineTracks({
  catalogSource,
  scene,
  line,
  media,
  videoRef,
  controllerRef,
  disabled,
  settings,
  onSettings,
  background,
  onBackground,
  monitor,
  onMonitor,
  onPlaying,
  onError,
  progress,
  children,
}: {
  catalogSource: string;
  scene: Scene;
  line: Line;
  media?: string;
  videoRef: RefObject<HTMLVideoElement | null>;
  controllerRef: RefObject<AbortController | null>;
  disabled: boolean;
  settings: VoiceSettings;
  onSettings: (v: VoiceSettings) => void;
  background: number;
  onBackground: (v: number) => void;
  monitor: boolean;
  onMonitor: (v: boolean) => void;
  onPlaying: (v: boolean) => void;
  onError: (v: string) => void;
  progress: number;
  children: React.ReactNode;
}) {
  const { t } = useLocale();
  const [playing, setPlaying] = useState<Listen>();
  const [position, setPosition] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const duration = line.end - line.start;
  const start = line.start + scene.offset;
  const catalog = scene.video.startsWith("/scenes/") && !scene.reference;
  const original = useClip(
    catalog ? catalogSource || undefined : scene.reference || scene.video,
    start,
    duration,
    catalog,
  );
  const take = useClip(media, 0, duration, duration <= 60);
  useEffect(() => {
    return () => controllerRef.current?.abort();
  }, [controllerRef, line.id, media]);

  async function listen(mode: Listen) {
    if (playing) {
      controllerRef.current?.abort();
      return;
    }
    const video = videoRef.current;
    if (!video || disabled || controllerRef.current) return;
    const request = new AbortController();
    const { signal } = request;
    controllerRef.current = request;
    setPlaying(mode);
    onError("");
    onPlaying(true);
    const muted = video.muted;
    video.pause();
    const stop = () => video.pause();
    signal.addEventListener("abort", stop);
    let ctx: AudioContext | undefined;
    try {
      ctx = new AudioContext();
      await ctx.resume();
      const withReference = mode !== "take";
      // When the embedded audio cannot be decoded use native video playback.
      // A separate reference must never silently fall back to mixed dialogue.
      if ((withReference && !original && scene.reference) || (mode !== "original" && !take))
        throw new Error("Could not play this track.");
      video.muted = !withReference || !!original;
      await seek(video, start, signal);
      signal.throwIfAborted();
      await video.play();
      signal.throwIfAborted();
      const at = ctx.currentTime;
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -15;
      compressor.ratio.value = 4;
      compressor.connect(ctx.destination);
      if (withReference && original) {
        const source = ctx.createBufferSource();
        source.buffer = original;
        source.connect(compressor);
        source.start(at);
      }
      if (mode !== "original" && take) voiceSource(ctx, take, compressor, settings, at);
      while (!video.paused && ctx.currentTime - at < duration) {
        setPosition((ctx.currentTime - at) / duration);
        await pause(25, signal);
      }
    } catch (e) {
      if (!signal.aborted) onError((e as Error).message);
    } finally {
      signal.removeEventListener("abort", stop);
      void ctx?.close();
      if (controllerRef.current === request) {
        video.pause();
        video.muted = muted;
        if (!signal.aborted) video.currentTime = start;
        controllerRef.current = null;
        setPlaying(undefined);
        setPosition(0);
        onPlaying(false);
      }
    }
  }
  const track = (mode: "original" | "take", title: string, buffer: AudioBuffer | null | undefined) => {
    const empty = mode === "take" && !media;
    const active = playing === mode || playing === "both";
    return (
      <button
        type="button"
        className={"wave-lane " + mode}
        aria-label={title}
        aria-pressed={active}
        disabled={disabled || empty || buffer === undefined || (!!playing && !active)}
        onClick={() => listen(mode)}
      >
        <span>
          {active ? <Square size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
          {title}
        </span>
        <span className="waveform">
          {buffer ? (
            <Wave buffer={buffer} />
          ) : (
            <small>
              {empty
                ? t("No recording yet", "Ще немає запису")
                : buffer === null
                  ? mode === "original" && !scene.reference
                    ? t("Play video sound", "Прослухати звук відео")
                    : t("Unavailable", "Недоступно")
                  : t("Loading…", "Завантаження…")}
            </small>
          )}
          {(active || progress > 0) && <i style={{ left: `${(active ? position : progress) * 100}%` }} />}
        </span>
      </button>
    );
  };
  return (
    <>
      <div className="wave-lanes">
        {track(
          "original",
          scene.reference ? t("Original voice", "Оригінал") : t("Video audio", "Звук відео"),
          original,
        )}
        {track("take", t("My take", "Мій дубль"), take)}
      </div>
      <div className="track-controls">
        <Button
          variant="secondary"
          disabled={disabled || !take || original === undefined || (!!playing && playing !== "both")}
          onClick={() => listen("both")}
        >
          {playing === "both" ? <Square /> : <AudioLines />}
          {playing === "both" ? t("Stop", "Стоп") : t("Play both", "Слухати разом")}
        </Button>
        <Button
          variant="ghost"
          title={t("Sound settings", "Налаштування звуку")}
          aria-label={t("Sound settings", "Налаштування звуку")}
          aria-expanded={expanded}
          disabled={disabled || !!playing}
          onClick={() => setExpanded(!expanded)}
        >
          <SlidersHorizontal />
          <span>{t("Sound", "Звук")}</span>
        </Button>
        {children}
      </div>
      {expanded && (
        <fieldset className="sound-options" disabled={disabled || !!playing}>
          <label>
            {t("Voice volume", "Гучність голосу")} <output>{Math.round(settings.level * 100)}%</output>
            <input
              type="range"
              min="0"
              max="2"
              step=".05"
              value={settings.level}
              onChange={(e) => onSettings({ ...settings, level: e.target.valueAsNumber })}
            />
          </label>
          <label>
            {t("Echo", "Відлуння")} <output>{Math.round(settings.echo * 100)}%</output>
            <input
              type="range"
              min="0"
              max=".6"
              step=".05"
              value={settings.echo}
              onChange={(e) => onSettings({ ...settings, echo: e.target.valueAsNumber })}
            />
          </label>
          {scene.background && (
            <label>
              {t("Background", "Фон")} <output>{Math.round(background * 100)}%</output>
              <input
                type="range"
                min="0"
                max="1"
                step=".05"
                value={background}
                onChange={(e) => onBackground(e.target.valueAsNumber)}
              />
            </label>
          )}
          <small>
            {t(
              "Voice settings apply to all takes in your mix. The host exports the final video.",
              "Налаштування голосу діють на всі дублі в міксі. Готове відео створює ведучий.",
            )}
          </small>
          <label className="monitor-option">
            <input type="checkbox" checked={monitor} onChange={(e) => onMonitor(e.target.checked)} />
            <Headphones size={16} />
            {t(
              "Hear original while recording · use headphones",
              "Слухати оригінал під час запису · вдягни навушники",
            )}
          </label>
        </fieldset>
      )}
    </>
  );
}
