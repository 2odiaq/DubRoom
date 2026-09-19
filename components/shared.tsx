"use client";
import { useRef, useState, type ReactNode, type RefObject } from "react";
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
export function Busy({ text = "Завантажуємо…" }: { text?: string }) {
  return (
    <div className="busy">
      <LoaderCircle className="spin" size={20} />
      {text}
    </div>
  );
}
export function SceneVideo({
  scene,
  videoRef,
  onTime,
  children,
  disabled = false,
}: {
  scene: Scene;
  videoRef?: RefObject<HTMLVideoElement | null>;
  onTime?: (time: number) => void;
  children?: ReactNode;
  disabled?: boolean;
}) {
  const ownRef = useRef<HTMLVideoElement>(null),
    ref = videoRef || ownRef;
  const [playing, setPlaying] = useState(false),
    [muted, setMuted] = useState(true),
    [current, setCurrent] = useState(0),
    [error, setError] = useState("");
  return (
    <div className="video-player">
      <div className="video-stage">
        <video
          ref={ref}
          crossOrigin="anonymous"
          src={scene.video}
          poster={scene.image || undefined}
          preload="metadata"
          muted={muted}
          playsInline
          onLoadedMetadata={(e) => {
            e.currentTarget.currentTime = scene.offset;
            setError("");
          }}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onError={() =>
            setError(
              "Не вдалося завантажити відео. Перевір підключення та повтори спробу.",
            )
          }
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            const t = Math.max(0, v.currentTime - scene.offset);
            setCurrent(Math.min(t, scene.duration));
            onTime?.(t);
            if (t >= scene.duration) {
              v.pause();
            }
            if (v.currentTime < scene.offset - 0.2)
              v.currentTime = scene.offset;
          }}
        />
        {children}
        {error && (
          <div className="video-error" role="alert">
            {error}
            <Button variant="secondary" onClick={() => ref.current?.load()}>
              Повторити
            </Button>
          </div>
        )}
      </div>
      <div className="video-controls">
        <Button
          size="icon"
          variant="ghost"
          aria-label={playing ? "Пауза" : "Відтворити сцену"}
          disabled={disabled}
          onClick={async () => {
            const v = ref.current;
            if (!v) return;
            if (playing) v.pause();
            else {
              if (v.currentTime >= scene.offset + scene.duration - 0.1)
                v.currentTime = scene.offset;
              try {
                await v.play();
              } catch {
                setError(
                  "Натисни відтворення ще раз після завантаження відео.",
                );
              }
            }
          }}
        >
          {playing ? <Pause /> : <Play />}
        </Button>
        <span>{time(current)}</span>
        <Slider
          aria-label="Позиція у сцені"
          min={0}
          max={scene.duration}
          step={0.1}
          value={[current]}
          disabled={disabled}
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
            muted ? "Увімкнути оригінальний звук" : "Вимкнути оригінальний звук"
          }
          disabled={disabled}
          onClick={() => setMuted(!muted)}
        >
          {muted ? <VolumeX /> : <Volume2 />}
        </Button>
      </div>
    </div>
  );
}
