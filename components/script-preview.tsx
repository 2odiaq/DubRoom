"use client";

import { useEffect, useRef, useState } from "react";
import { Captions, CaptionsOff, Play, Repeat2 } from "lucide-react";
import { toast } from "sonner";
import { useLocale } from "@/lib/locale";
import { time } from "@/lib/scenes";
import type { Scene } from "@/lib/types";
import { SceneVideo } from "./shared";

export function ScriptPreview({ scene }: { scene: Scene }) {
  const { t } = useLocale();
  const video = useRef<HTMLVideoElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(0);
  const [ready, setReady] = useState(false);
  const [subtitles, setSubtitles] = useState(true);
  const [repeat, setRepeat] = useState(false);
  const [focused, setFocused] = useState<string>();
  const lines = [...scene.lines].sort((a, b) => a.start - b.start);
  const active = lines.filter((line) => line.start <= now && now < line.end);
  const current =
    active[0] ?? lines.find((line) => line.start > now) ?? lines.at(-1);
  const target = lines.find((l) => l.id === focused) ?? current;

  useEffect(() => {
    const box = list.current;
    const row = box?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!box || !row || !video.current || video.current.paused) return;
    if (
      row.offsetTop < box.scrollTop ||
      row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight
    )
      box.scrollTop = Math.max(0, row.offsetTop - box.clientHeight / 3);
  }, [current?.id]);

  function rehearse(start: number, id: string) {
    const v = video.current;
    if (!v) return;
    setFocused(id);
    setNow(start);
    v.currentTime = scene.offset + start;
    void v.play().catch((e) => {
      if (e.name !== "AbortError")
        toast.error(
          t("Could not play this line.", "Не вдалося відтворити репліку."),
        );
    });
  }

  return (
    <div className="script-preview">
      <SceneVideo
        scene={scene}
        videoRef={video}
        onReady={setReady}
        interactive
        onTime={(position) => {
          setNow(position);
          if (repeat && target && video.current && !video.current.paused) {
            if (position >= target.end && position < target.end + 0.6)
              video.current.currentTime = scene.offset + target.start;
            else if (
              position < target.start - 0.2 ||
              position >= target.end + 0.6
            )
              setRepeat(false);
          }
        }}
      >
        {subtitles && active.length > 0 && (
          <div className="preview-captions">
            {active.map((line) => {
              const actor = scene.characters.find(
                (c) => c.id === line.characterId,
              );
              return (
                <p key={line.id}>
                  <b style={{ color: actor?.color }}>{actor?.name}</b>{" "}
                  {line.text}
                </p>
              );
            })}
          </div>
        )}
      </SceneVideo>
      <section className="preview-script">
        <div className="preview-tools">
          <h3>{t("Script", "Сценарій")}</h3>
          <button
            type="button"
            aria-pressed={repeat}
            disabled={!ready}
            title={t("Loop line", "Повторювати репліку")}
            aria-label={t("Loop line", "Повторювати репліку")}
            onClick={() => {
              if (!repeat && current) rehearse(current.start, current.id);
              setRepeat(!repeat);
            }}
          >
            <Repeat2 size={18} />
          </button>
          <button
            type="button"
            aria-pressed={subtitles}
            title={t("Captions", "Субтитри")}
            aria-label={t("Captions", "Субтитри")}
            onClick={() => setSubtitles(!subtitles)}
          >
            {subtitles ? <Captions size={19} /> : <CaptionsOff size={19} />}
          </button>
        </div>
        <p>
          {t(
            "Select a line to rehearse it. No mic needed.",
            "Натисни на репліку, щоб відрепетирувати її.",
          )}
        </p>
        <div className="script-cues" ref={list}>
          {lines.map((line) => {
            const actor = scene.characters.find(
              (c) => c.id === line.characterId,
            );
            return (
              <button
                type="button"
                key={line.id}
                disabled={!ready}
                aria-current={line.id === current?.id}
                onClick={() => rehearse(line.start, line.id)}
              >
                <span>
                  <b style={{ color: actor?.color }}>{actor?.name}</b>
                  <small>
                    {time(line.start)} <Play size={11} />
                  </small>
                </span>
                {line.text}
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
