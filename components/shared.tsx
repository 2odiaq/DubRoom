"use client";
import { useLocale } from "@/lib/locale";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { isCatalogClip, catalogClipUrl } from "@/lib/clip";
import { repairedPreview } from "@/lib/mp4-timing";
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Film,
  LoaderCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { time } from "@/lib/scenes";
import type { Scene } from "@/lib/types";
export function SelectField({
  value,
  onChange,
  options,
  label,
  disabled = false,
}: {
  value: string;
  onChange: (v: string) => void;
  options: (string | { value: string; label: string })[];
  label: string;
  disabled?: boolean;
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) =>
          typeof o === "string" ? (
            <SelectItem key={o} value={o}>
              {o}
            </SelectItem>
          ) : (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ),
        )}
      </SelectContent>
    </Select>
  );
}
export function Empty({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <Film size={32} />
      <h3>{title}</h3>
      <p>{children}</p>
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}
export function Busy({ text }: { text?: string }) {
  const { t: tr } = useLocale();
  return (
    <div className="busy">
      <LoaderCircle className="spin" size={20} />
      {text ?? tr("Loading…", "Завантажуємо…")}
    </div>
  );
}
export function SceneVideo({
  scene,
  videoRef,
  onTime,
  onReady,
  children,
  disabled = false,
  interactive = false,
  showControls = true,
}: {
  scene: Scene;
  videoRef?: RefObject<HTMLVideoElement | null>;
  onTime?: (time: number) => void;
  onReady?: (ready: boolean) => void;
  children?: ReactNode;
  disabled?: boolean;
  interactive?: boolean;
  showControls?: boolean;
}) {
  const { t: tr } = useLocale();
  const ownRef = useRef<HTMLVideoElement>(null),
    ref = videoRef || ownRef;
  const [playing, setPlaying] = useState(false),
    [muted, setMuted] = useState(false),
    [current, setCurrent] = useState(0),
    [error, setError] = useState<[string, string] | null>(null);
  const [buffer, setBuffer] = useState<{ src: string; url: string }>();
  const [attempt, setAttempt] = useState(0);
  const src = scene.video;
  const catalog = isCatalogClip(src);
  const prepare = catalog || src.startsWith("/api/media/");
  const playable = !prepare ? src : buffer?.src === src ? buffer.url : undefined;
  const loadError = () =>
    setError([
      "Couldn't load the video. Check your connection and try again.",
      "Не вдалося завантажити відео. Перевір підключення та повтори спробу.",
    ]);
  useEffect(() => {
    if (!prepare) return;
    const request = new AbortController();
    let url: string | undefined;
    const loading = catalog
      ? catalogClipUrl(src, request.signal)
      : repairedPreview(src, request.signal).catch(() => undefined);
    void loading
      .then((result) => {
        if (request.signal.aborted) {
          if (result) URL.revokeObjectURL(result);
          return;
        }
        url = result;
        setBuffer({ src, url: result ?? src });
      })
      .catch(() => {
        if (!request.signal.aborted) loadError();
      });
    return () => {
      request.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [src, catalog, prepare, attempt]);
  const playLabel = playing
    ? tr("Pause", "Пауза")
    : tr("Play scene", "Відтворити сцену");
  async function togglePlay() {
    const v = ref.current;
    if (!v || disabled) return;
    if (!v.paused) return v.pause();
    if (
      v.ended ||
      v.currentTime < scene.offset ||
      v.currentTime >= scene.offset + scene.duration - 0.1
    )
      v.currentTime = scene.offset;
    try {
      await v.play();
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      setError([
        "Playback failed. Try another browser or check your connection.",
        "Відео не відтворюється. Спробуй інший браузер або перевір підключення.",
      ]);
    }
  }
  return (
    <div className="video-player">
      <div className="video-stage">
        <video
          ref={ref}
          crossOrigin="anonymous"
          src={playable}
          poster={scene.image || undefined}
          preload="metadata"
          muted={muted}
          playsInline
          onLoadedMetadata={(e) => {
            if (showControls && scene.offset > 0) e.currentTarget.currentTime = scene.offset;
            setError(null);
            onReady?.(true);
          }}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
          onError={() => {
            onReady?.(false);
            loadError();
          }}
          onTimeUpdate={(e) => {
            // The editor has its own transport, including selection boundaries and loops.
            if (!showControls) return;
            const v = e.currentTarget;
            const t = Math.max(0, v.currentTime - scene.offset);
            setCurrent(Math.min(t, scene.duration));
            onTime?.(Math.min(t, scene.duration));
            if (t >= scene.duration) {
              v.pause();
            }
            if (v.currentTime < scene.offset - 0.2)
              v.currentTime = scene.offset;
          }}
        />
        {!playable && !error && (
          <div className="video-hit" role="status">
            <LoaderCircle
              className="spin"
              aria-label={tr("Loading clip", "Завантажую кліп")}
            />
          </div>
        )}
        {interactive && playable && !error && (
          <button
            type="button"
            className="video-hit"
            tabIndex={-1}
            aria-hidden="true"
            onClick={togglePlay}
            disabled={disabled}
          >
            {!playing && (
              <span>
                <Play size={22} fill="currentColor" />
              </span>
            )}
          </button>
        )}
        {children}
        {error && (
          <div className="video-error" role="alert">
            {tr(...error)}
            <Button
              variant="secondary"
              onClick={() => {
                setError(null);
                if (!prepare) return ref.current?.load();
                setBuffer(undefined);
                setAttempt((n) => n + 1);
              }}
            >
              {tr("Try again", "Повторити")}
            </Button>
          </div>
        )}
      </div>
      {showControls && <div className="video-controls">
        <Button
          size="icon"
          variant="ghost"
          aria-label={playLabel}
          disabled={disabled || !playable}
          onClick={togglePlay}
        >
          {playing ? <Pause /> : <Play />}
        </Button>
        <span>{time(current)}</span>
        <Slider
          aria-label={tr("Scene position", "Позиція у сцені")}
          min={0}
          max={scene.duration}
          step={0.1}
          value={[current]}
          disabled={disabled || !playable}
          onValueChange={([v]) => {
            if (ref.current) ref.current.currentTime = scene.offset + v;
            setCurrent(v);
          }}
        />
        <span>{time(scene.duration)}</span>
        <Button
          variant="ghost"
          size="icon"
          aria-label={
            muted
              ? tr("Unmute original audio", "Увімкнути оригінальний звук")
              : tr("Mute original audio", "Вимкнути оригінальний звук")
          }
          disabled={disabled}
          onClick={() => setMuted(!muted)}
        >
          {muted ? <VolumeX /> : <Volume2 />}
        </Button>
      </div>}
    </div>
  );
}
