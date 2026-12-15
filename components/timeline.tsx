"use client";

import {
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
  type ReactNode,
} from "react";
import { ZoomIn, ZoomOut, Maximize2 } from "lucide-react";
import { useLocale } from "@/lib/locale";
import type { Line, Scene } from "@/lib/types";
import { audioWindow } from "@/lib/mixer";
import { clamp, clipStamp, cueRows, dragInterval, type Interval, type DragMode } from "@/lib/editor";
import { time } from "@/lib/scenes";
import { Button } from "./ui/button";

const tileSeconds = 30;
const density = 200;

// Decode only visible tiles, keeping peaks instead of the full PCM of a long episode.
function Waveform({
  src,
  playing,
  offset,
  duration,
  origin,
  span,
}: {
  src: string;
  playing: boolean;
  offset: number;
  duration: number;
  origin: number;
  span: number;
}) {
  const { t } = useLocale();
  const canvas = useRef<HTMLCanvasElement>(null);
  const cache = useMemo(
    () => ({ key: JSON.stringify([src, offset, duration]), tiles: new Map<number, Float32Array>() }),
    [src, offset, duration],
  );
  const first = Math.floor(origin / tileSeconds);
  const last = Math.ceil((origin + span) / tileSeconds) - 1;
  const [revision, update] = useState(0);
  const [failed, setFailed] = useState("");
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = canvas.current!;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    // Give playback priority over a second download/decode of the same video.
    if (!src || playing) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      for (let i = first; i <= last; i++) {
        if (cache.tiles.has(i)) continue;
        const start = i * tileSeconds;
        const length = Math.min(duration - start, tileSeconds);
        if (length <= 0) break;
        // A blob URL can now point at an entire user upload, not just a short catalog clip.
        const buffer = await audioWindow(src, offset + start, length, signal);
        signal.throwIfAborted();
        const peaks = new Float32Array(tileSeconds * density);
        for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
          const data = buffer.getChannelData(channel);
          const step = buffer.sampleRate / density;
          for (let j = 0; j < peaks.length; j++) {
            const stop = Math.min(data.length, Math.floor((j + 1) * step));
            let peak = peaks[j];
            for (let k = Math.floor(j * step); k < stop; k++) peak = Math.max(peak, Math.abs(data[k]));
            peaks[j] = peak;
          }
        }
        cache.tiles.set(i, peaks);
        setFailed("");
        update((v) => v + 1);
      }
    }
    const timer = setTimeout(
      () =>
        void load().catch(() => {
          if (!signal.aborted) setFailed(cache.key);
        }),
      70,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [src, offset, duration, first, last, cache, playing]);
  useEffect(() => {
    const el = canvas.current;
    if (!el || !width) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    el.width = width * 2;
    el.height = 160;
    const count = Math.ceil(width / 3);
    const values = new Float32Array(count);
    let max = 0.01;
    for (let i = 0; i < count; i++) {
      const a = Math.floor((origin + (span * i) / count) * density);
      const b = Math.ceil((origin + (span * (i + 1)) / count) * density);
      for (let j = a; j < b; j++) {
        const tile = cache.tiles.get(Math.floor(j / (density * tileSeconds)));
        if (tile) values[i] = Math.max(values[i], tile[j % tile.length]);
      }
      max = Math.max(max, values[i]);
    }
    ctx.fillStyle = "#70deca";
    for (let x = 0; x < count; x++) {
      const h = Math.max(2, Math.pow(values[x] / max, 0.65) * 148);
      ctx.fillRect(x * 6, 80 - h / 2, 4, h);
    }
  }, [cache, revision, origin, span, width]);
  return (
    <>
      <canvas ref={canvas} aria-hidden />
      {failed === cache.key ? (
        <span className="wave-status">
          {t(
            "No waveform available. Drag here to select by video.",
            "Хвиля недоступна. Виділи фрагмент тут за відео.",
          )}
        </span>
      ) : (
        (!src || !cache.tiles.has(first)) && (
          <span className="wave-status">
            {playing ? t("Pause to load waveform", "Призупини для завантаження хвилі") : t("Loading audio…", "Завантажую звук…")}
          </span>
        )
      )}
    </>
  );
}

type Gesture = {
  id: number;
  mode: DragMode | "seek";
  base: Interval;
  line?: Line;
  anchor: number;
  clientX: number;
  changed: boolean;
};
export type TimelineHandle = { reveal: (range: Interval) => void };
export function Timeline({
  scene,
  selected,
  position,
  playing,
  source,
  handle,
  mark,
  onSeek,
  onCommit,
  onSelect,
  children,
}: {
  scene: Scene;
  selected?: Line;
  position: number;
  playing: boolean;
  source: string;
  handle: RefObject<TimelineHandle | null>;
  mark: number | null;
  onSeek: (at: number) => void;
  onCommit: (range: Interval, line?: Line) => void;
  onSelect: (line: Line) => void;
  children: ReactNode;
}) {
  const { t } = useLocale();
  const { duration, lines } = scene;
  const [view, setView] = useState({ start: 0, length: duration > 45 ? 30 : duration });
  const span = Math.min(duration, view.length);
  const origin = clamp(view.start, 0, duration - span);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<Gesture | null>(null);
  const [draft, setDraft] = useState<{ range: Interval; line?: Line }>();
  const [width, setWidth] = useState(800);
  const active = draft?.range ?? selected;
  const marked = mark === null ? null : { start: Math.min(mark, position), end: Math.max(mark, position) };
  const rows = useMemo(() => cueRows(lines), [lines]);
  const percent = (at: number) => (100 * (at - origin)) / span + "%";
  const rect = (range: Interval) => ({
    left: percent(range.start),
    width: (100 * (range.end - range.start)) / span + "%",
  });
  const speaker =
    scene.characters.find((c) => c.id === (draft?.line ?? selected)?.characterId) ?? scene.characters[0];
  const tick =
    [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900].find(
      (v) => v >= (span * 86) / width,
    ) ?? 900;
  const ticks = Array.from(
    { length: Math.ceil(span / tick) + 1 },
    (_, i) => (Math.ceil(origin / tick) + i) * tick,
  ).filter((x) => x <= origin + span);
  function frame(center: number, length: number) {
    const next = clamp(length, Math.min(1, duration), duration);
    setView({ start: clamp(center - next / 2, 0, duration - next), length: next });
  }
  useImperativeHandle(handle, () => ({
    reveal(range) {
      if (range.start < origin || range.end > origin + span)
        frame((range.start + range.end) / 2, Math.max(span, (range.end - range.start) * 1.2));
    },
  }));
  useEffect(() => {
    const el = box.current!;
    const observer = new ResizeObserver(() => setWidth(Math.max(100, el.clientWidth)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (
      playing &&
      (position < origin || position >= origin + span) &&
      span < duration &&
      position < duration
    ) {
      const id = requestAnimationFrame(() =>
        setView({ start: clamp(position - span * 0.12, 0, duration - span), length: span }),
      );
      return () => cancelAnimationFrame(id);
    }
  }, [playing, position, origin, span, duration]);

  function atX(clientX: number) {
    const bounds = box.current!.getBoundingClientRect();
    const x = clientX - bounds.left - box.current!.clientLeft;
    return clamp(origin + (span * x) / box.current!.clientWidth, origin, origin + span);
  }
  function begin(e: PointerEvent, mode: Gesture["mode"], line?: Line) {
    if (e.button !== 0 || drag.current || !e.isPrimary) return;
    e.stopPropagation();
    const anchor = atX(e.clientX);
    drag.current = {
      id: e.pointerId,
      mode,
      base: line ?? { start: anchor, end: anchor },
      anchor,
      clientX: e.clientX,
      changed: false,
      line,
    };
    box.current!.setPointerCapture(e.pointerId);
    if (line) onSelect(line);
    onSeek(line ? (mode === "end" ? line.end : line.start) : anchor);
  }
  function move(e: PointerEvent) {
    const g = drag.current;
    if (!g || g.id !== e.pointerId) return;
    if (!g.changed && Math.abs(e.clientX - g.clientX) < 3) return;
    g.changed = true;
    const pointer = atX(e.clientX);
    if (g.mode === "seek") {
      onSeek(pointer);
      return;
    }
    const range = dragInterval(g.mode, g.base, g.anchor, pointer, duration);
    setDraft({ range, line: g.line });
    onSeek(
      g.mode === "move"
        ? range.start
        : g.mode === "start"
          ? range.start
          : g.mode === "end"
            ? range.end
            : pointer,
    );
  }
  function finish(e: PointerEvent, commit: boolean) {
    const g = drag.current;
    if (!g || g.id !== e.pointerId) return;
    drag.current = null;
    setDraft(undefined);
    if (commit && g.mode !== "seek" && (g.changed || Math.abs(e.clientX - g.clientX) >= 3)) {
      const interval = dragInterval(g.mode, g.base, g.anchor, atX(e.clientX), duration);
      onCommit(interval, g.line);
    }
  }
  function zoom(multiplier: number) {
    const cursorVisible = position >= origin && position <= origin + span;
    const nearSelection = active && position >= active.start - 0.01 && position <= active.end + 0.01;
    const center =
      active &&
      nearSelection &&
      active.end > origin &&
      active.start < origin + span &&
      active.end - active.start <= span * multiplier
        ? clamp((active.start + active.end) / 2, origin, origin + span)
        : cursorVisible
          ? position
          : origin + span / 2;
    frame(center, span * multiplier);
  }
  const blocks = useMemo(
    () =>
      lines
        .map((l, i) => ({ line: draft?.line === l ? { ...l, ...draft.range } : l, index: i, row: rows[i] }))
        .filter(({ line }) => line.end > origin && line.start < origin + span),
    [lines, draft, rows, origin, span],
  );
  const rowCount = Math.max(1, ...blocks.map((b) => b.row + 1));

  return (
    <section className="cut-timeline" aria-label={t("Timeline", "Часова шкала")}>
      <div className="cut-transport">
        {children}
        <span className="cut-instruction">
          {mark !== null
            ? t("Press Set end after the last word", "Після останнього слова натисни «Кінець»")
            : t("Drag across the waveform to add a line", "Проведи по хвилі, щоб додати репліку")}
        </span>
        <div className="cut-zoom">
          <Button
            variant="ghost"
            size="icon"
            disabled={span >= duration}
            aria-label={t("Zoom out", "Віддалити")}
            title={t("Zoom out", "Віддалити")}
            onClick={() => zoom(2)}
          >
            <ZoomOut />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            disabled={span <= 1}
            aria-label={t("Zoom in", "Наблизити")}
            title={t("Zoom in", "Наблизити")}
            onClick={() => zoom(0.5)}
          >
            <ZoomIn />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            disabled={span >= duration}
            aria-label={t("Fit entire clip", "Показати весь кліп")}
            title={t("Fit entire clip", "Показати весь кліп")}
            onClick={() => frame(duration / 2, duration)}
          >
            <Maximize2 />
          </Button>
        </div>
      </div>
      <div
        ref={box}
        className="cut-grid"
        onPointerMove={move}
        onPointerUp={(e) => finish(e, true)}
        onPointerCancel={(e) => finish(e, false)}
        onLostPointerCapture={(e) => finish(e, false)}
      >
        <div
          className="cut-ruler"
          onPointerDown={(e) => begin(e, "seek")}
          role="slider"
          aria-label={t("Playhead", "Позиція відтворення")}
          aria-valuemin={0}
          aria-valuemax={duration}
          aria-valuenow={position}
          aria-valuetext={clipStamp(position)}
          tabIndex={0}
          onKeyDown={(e) => {
            if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
            e.preventDefault();
            const next = clamp(
              e.key === "Home"
                ? 0
                : e.key === "End"
                  ? duration
                  : position + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 1 : 0.05),
              0,
              duration,
            );
            onSeek(next);
            if (next < origin || next > origin + span) frame(next, span);
          }}
        >
          {ticks.map((v) => (
            <span key={v} style={{ left: percent(v) }}>
              {(v - origin) / span > 1 - 68 / width ? "" : tick < 1 ? clipStamp(v).slice(0, 8) : time(v)}
            </span>
          ))}
        </div>
        <div
          className="cut-audio"
          onPointerDown={(e) => begin(e, "draw")}
          aria-label={t("Drag to select dialogue", "Виділи репліку на хвилі")}
        >
          <Waveform src={source} playing={playing} offset={scene.offset} duration={duration} origin={origin} span={span} />
          {marked && !draft && <div className="cut-marked" style={rect(marked)} />}
          {active && (!marked || draft) && (
            <div className="cut-selection" style={{ ...rect(active), color: speaker.color }}>
              {(["start", "end"] as const).map((edge) => {
                const label =
                  edge === "start" ? t("Line start", "Початок репліки") : t("Line end", "Кінець репліки");
                return (
                  <button
                    key={edge}
                    className={"cut-edge " + edge}
                    aria-label={label}
                    title={label + " · " + clipStamp(active[edge])}
                    onPointerDown={(e) => selected && begin(e, edge, selected)}
                    onKeyDown={(e) => {
                      if (!selected || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
                      e.preventDefault();
                      const pos =
                        selected[edge] + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 0.5 : 0.05);
                      onCommit(dragInterval(edge, selected, selected[edge], pos, duration), selected);
                    }}
                  >
                    <i />
                  </button>
                );
              })}
              {draft && (
                <output>
                  {(active.end - active.start).toFixed(2)} {t("s", "с")}
                </output>
              )}
            </div>
          )}
        </div>
        <div
          className="cut-clips"
          style={{ height: Math.min(rowCount, 3) * 38 + 6 }}
          onPointerDown={(e) => begin(e, "draw")}
        >
          {blocks.map(({ line, index, row }) => {
            const actor = scene.characters.find((c) => c.id === line.characterId);
            return (
              <button
                key={line.id}
                className="cut-block"
                style={{ ...rect(line), top: 4 + row * 38, color: actor?.color }}
                aria-current={selected?.id === line.id}
                aria-label={t("Line", "Репліка") + " " + (index + 1) + " · " + actor?.name}
                title={actor?.name + " · " + line.text}
                onPointerDown={(e) => begin(e, "move", line)}
                onClick={(e) => {
                  if (e.detail === 0) onSelect(line);
                }}
              >
                <b>{actor?.name}</b> {line.text}
              </button>
            );
          })}
        </div>
        {position >= origin && position <= origin + span && (
          <div className="cut-head" style={{ left: percent(position) }} />
        )}
      </div>
      {span < duration && (
        <div className="cut-pan">
          <span>{clipStamp(origin).slice(0, 7)}</span>
          <button
            type="button"
            aria-label={t("Scroll left", "Прокрутити вліво")}
            onClick={() => frame(origin - span * 0.25, span)}
          >
            ‹
          </button>
          <input
            type="range"
            min={0}
            max={duration - span}
            step={0.01}
            value={origin}
            aria-label={t("Scroll timeline", "Прокрутити шкалу")}
            onChange={(e) => setView({ length: span, start: e.target.valueAsNumber })}
          />
          <button
            type="button"
            aria-label={t("Scroll right", "Прокрутити вправо")}
            onClick={() => frame(origin + span * 1.25, span)}
          >
            ›
          </button>
          <span>{clipStamp(origin + span).slice(0, 7)}</span>
        </div>
      )}
    </section>
  );
}
