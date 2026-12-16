"use client";
import {
  useEffect,
  useEffectEvent,
  useMemo,
  useImperativeHandle,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  ArrowLeft,
  Save,
  Plus,
  Trash2,
  Scissors,
  Merge,
  Upload,
  Download,
  Sparkles,
  FileVideo,
  X,
  Music2,
  AudioLines,
  LoaderCircle,
  Play,
  Pause,
  Undo2,
  Redo2,
  Flag,
  Pencil,
  UserPlus,
  Settings2,
  Captions,
  Repeat2,
  Check,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { SceneVideo, SelectField } from "./shared";
import { api } from "@/lib/api-client";
import { useLocale } from "@/lib/locale";
import { parseSrt, toSrt, sceneSchema } from "@/lib/domain";
import { download, seek } from "@/lib/audio";
import type { Scene, Line } from "@/lib/types";
import {
  editableScene,
  fitCues,
  validTiming,
  clipStamp,
  dragInterval,
  lineAtCursor,
  type Interval,
} from "@/lib/editor";
import { Timeline, type TimelineHandle } from "./timeline";
import { useEditorPlayer } from "./use-editor-player";
import "./editor.css";

import { maxSeconds, maxLines, fileLimits, MiB } from "@/lib/media-limits";
import { uploadMedia } from "@/lib/upload";
import { prepareClip } from "@/lib/mp4-timing";
import { time } from "@/lib/scenes";

type ClipInfo = { file: File; duration: number; poster: Blob | null; image: string };

async function inspectClip(original: File, signal: AbortSignal): Promise<ClipInfo> {
  const file = await prepareClip(original, signal);
  signal.throwIfAborted();
  const video = document.createElement("video");
  const url = URL.createObjectURL(file);
  try {
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = url;
    await seek(video, 0.1, signal);
    if (!video.videoWidth || !video.videoHeight) throw new Error("Could not open the video.");
    let duration = video.duration;
    // Browser-recorded WebM files can omit the container duration.
    if (!Number.isFinite(duration)) {
      const { Input, BlobSource, MP4, WEBM } = await import("mediabunny");
      const input = new Input({ source: new BlobSource(file), formats: [MP4, WEBM] });
      try {
        duration = await input.computeDuration();
      } finally {
        input.dispose();
      }
    }
    if (!Number.isFinite(duration) || duration > maxSeconds || duration < 1)
      throw new Error("Choose a clip between 1 second and 30 minutes long.");
    let poster: Blob | null = null;
    try {
      const canvas = document.createElement("canvas");
      const scale = 640 / Math.max(video.videoWidth, video.videoHeight);
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
      poster = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
    } catch {
      // The clip remains usable when poster extraction is unsupported.
    }
    return { file, duration, poster, image: poster ? URL.createObjectURL(poster) : "" };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

type TrackKind = "background" | "reference";
const trackKinds: TrackKind[] = ["background", "reference"];

function TrackFields({
  tracks,
  onChange,
  disabled,
  onError,
}: {
  tracks: Partial<Record<TrackKind, string | File>>;
  onChange: (kind: TrackKind, file?: File) => void;
  disabled: boolean;
  onError: (message: string) => void;
}) {
  const { t } = useLocale();
  return (
    <div className="track-fields">
      {trackKinds.map((kind) => {
        const current = tracks[kind];
        const title =
          kind === "background" ? t("Background", "Фон") : t("Original voice", "Оригінальний голос");
        return (
          <div key={kind}>
            <label className="track-file">
              {kind === "background" ? <Music2 size={19} /> : <AudioLines size={19} />}
              <span>
                <b>{title}</b>
                <small>
                  {current instanceof File
                    ? current.name
                    : kind === "background"
                      ? t("Music and effects for the final dub", "Музика та ефекти для готового дубляжу")
                      : t("Voice only, for rehearsal", "Лише голос для репетиції")}
                </small>
              </span>
              <span>{current ? t("Change", "Замінити") : t("Add", "Додати")}</span>
              <input
                type="file"
                className="sr-only"
                aria-label={title}
                disabled={disabled}
                accept="audio/webm,audio/mp4,audio/mpeg,audio/wav,audio/x-wav,audio/ogg,.m4a"
                onChange={(event) => {
                  let file = event.target.files?.[0];
                  event.target.value = "";
                  if (!file) return;
                  if (file.type === "audio/x-m4a" || file.name.toLowerCase().endsWith(".m4a"))
                    file = new File([file], file.name, { type: "audio/mp4" });
                  if (
                    !file.size ||
                    ![
                      "audio/webm",
                      "audio/mp4",
                      "audio/mpeg",
                      "audio/wav",
                      "audio/x-wav",
                      "audio/ogg",
                    ].includes(file.type)
                  )
                    return onError("Unsupported file format.");
                  if (file.size > fileLimits[kind] * MiB)
                    return onError(`The maximum file size is ${fileLimits[kind]} MB.`);
                  onChange(kind, file);
                }}
              />
            </label>
            {current && (
              <button
                type="button"
                disabled={disabled}
                aria-label={t("Remove", "Видалити") + " " + title}
                onClick={() => onChange(kind)}
              >
                <X size={16} />
              </button>
            )}
            {typeof current === "string" && current && (
              <audio preload="metadata" controls src={current} aria-label={title} />
            )}
          </div>
        );
      })}
      <small>
        {t(
          "Use tracks synced to the video from 00:00. Without a background track, only recorded voices are exported.",
          "Доріжки мають збігатися з відео від 00:00. Без фону в готовому відео звучатимуть лише записані голоси.",
        )}
      </small>
    </div>
  );
}

export function UploadScene({
  open,
  onClose,
  onUploaded,
}: {
  open: boolean;
  onClose: () => void;
  onUploaded: (scene: Scene, video: File, reference?: File) => void;
}) {
  const { t, message } = useLocale();
  const [tracks, setTracks] = useState<Partial<Record<TrackKind, File>>>({});
  const [progress, setProgress] = useState(0);
  const cancel = useRef<AbortController | null>(null);
  const cache = useRef(new WeakMap<File, Partial<Record<TrackKind | "clip", string>>>());
  const [file, setFile] = useState<File | null>(null),
    [clip, setClip] = useState<ClipInfo | null>(null),
    [dragging, setDragging] = useState(false),
    [rights, setRights] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");

  useEffect(() => {
    if (!file) return;
    const controller = new AbortController();
    let image = "";
    inspectClip(file, controller.signal)
      .then((info) => {
        image = info.image;
        if (!controller.signal.aborted) setClip(info);
        else if (image) URL.revokeObjectURL(image);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setError(e instanceof Error ? e.message : "Could not open the video.");
          setFile(null);
        }
      });
    return () => {
      controller.abort();
      if (image) URL.revokeObjectURL(image);
    };
  }, [file]);

  function choose(candidate?: File) {
    if (busy || candidate === file) return;
    setError("");
    if (!candidate || file) setTracks({});
    setRights(false);
    setClip(null);
    setDragging(false);
    setFile(null);
    if (!candidate) return;
    // Some desktop file pickers return an empty MIME type for WebM.
    const ext = candidate.name.split(".").at(-1)?.toLowerCase();
    if (
      (!candidate.type || candidate.type === "application/octet-stream") &&
      (ext === "webm" || ext === "mp4")
    )
      candidate = new File([candidate], candidate.name, { type: `video/${ext}` });
    if (!candidate.size || !["video/mp4", "video/webm"].includes(candidate.type.split(";")[0])) {
      setError(t("Choose a non-empty MP4 or WebM video.", "Обери непорожнє відео MP4 або WebM."));
    } else if (candidate.size > fileLimits.clip * MiB) {
      setError("Clips can be up to 1 GB.");
    } else {
      setFile(candidate);
    }
  }

  async function upload() {
    if (!file || !clip || !rights || busy) return;
    setBusy(true);
    setError("");
    const { duration, poster } = clip;
    const controller = new AbortController();
    cancel.current = controller;
    setProgress(0);
    try {
      const total = clip.file.size + (tracks.background?.size ?? 0) + (tracks.reference?.size ?? 0);
      let uploaded = 0;
      const send = async (asset: File, kind: TrackKind | "clip") => {
        const previous = cache.current.get(asset)?.[kind];
        const url =
          previous ||
          (
            await uploadMedia(
              asset,
              kind,
              { duration: String(duration) },
              (p) => setProgress((uploaded + asset.size * p) / total),
              "upload",
              controller.signal,
            )
          ).url;
        cache.current.set(asset, { ...cache.current.get(asset), [kind]: url });
        uploaded += asset.size;
        return url;
      };
      const video = await send(clip.file, "clip");
      const background = tracks.background ? await send(tracks.background, "background") : undefined;
      const reference = tracks.reference ? await send(tracks.reference, "reference") : undefined;
      controller.signal.throwIfAborted();
      let image = "";
      if (poster) {
        const f = new FormData();
        f.append("file", poster, "preview.jpg");
        f.append("kind", "thumb");
        try {
          image = (await api<{ url: string }>("upload", f)).url;
        } catch {
          // A failed poster upload should not require uploading the video again.
        }
      }
      controller.signal.throwIfAborted();
      const filename = file.name
        .replace(/\.[^.]+$/, "")
        .trim()
        .slice(0, 100);
      const sceneDuration = Math.round(duration * 100) / 100;

      onUploaded({
        id: "",
        title: filename.length >= 2 ? filename : t("My scene", "Моя сцена"),
        description: "",
        genre: "Comedy",
        difficulty: "Easy",
        language: t("English", "Українська"),
        duration: sceneDuration,
        offset: 0,
        image,
        video,
        background,
        reference,
        characters: [{ id: "c0", name: t("Character 1", "Персонаж 1"), color: "#a78bfa" }],
        lines: [],
        tags: [t("Custom scene", "Власна сцена")],
        author: "",
        source: "",
        license: t("Original content", "Авторський контент"),
        version: 1,
        visibility: "private",
      }, clip.file, tracks.reference);
      setTracks({});
      setFile(null);
      setClip(null);
      setRights(false);
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Could not upload the clip.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v && !busy) {
          choose();
          onClose();
        }
      }}
    >
      <DialogContent className="upload-dialog" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{t("Upload a clip", "Завантажити кліп")}</DialogTitle>
          <DialogDescription>
            {t(
              "Add a video and optional audio tracks. New clips are private.",
              "Додай відео й за бажанням звукові доріжки. Нові кліпи приватні.",
            )}
          </DialogDescription>
        </DialogHeader>
        <label
          className="upload-zone"
          data-dragging={dragging}
          onDragOver={(e) => {
            e.preventDefault();
            if (!busy) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            if (e.dataTransfer.files.length) choose(e.dataTransfer.files[0]);
            setDragging(false);
          }}
        >
          {clip?.image ? (
            <span className="clip-poster" style={{ backgroundImage: `url("${clip.image}")` }} />
          ) : file && !clip ? (
            <LoaderCircle className="spin" size={40} />
          ) : (
            <FileVideo size={40} />
          )}
          <b>{file?.name || t("Choose or drop a video here", "Обери або перетягни відео")}</b>
          <span role="status">
            {clip && file
              ? `${time(clip.duration)} · ${(file.size / 1024 / 1024).toFixed(2)} ${t("MB", "МБ")} · ${t("Change", "Змінити")}`
              : file
                ? t("Checking clip…", "Перевіряємо кліп…")
                : t("MP4 or WebM · up to 30 min · 1 GB", "MP4 або WebM · до 30 хв · 1 ГБ")}
          </span>
          <input
            className="sr-only"
            type="file"
            accept="video/mp4,video/webm"
            aria-label={t("Video file", "Відеофайл")}
            disabled={busy}
            onChange={(e) => {
              const next = e.target.files?.[0];
              if (next) choose(next);
              e.target.value = "";
            }}
          />
        </label>
        <TrackFields
          tracks={tracks}
          onError={setError}
          disabled={busy}
          onChange={(kind, asset) => {
            setError("");
            setTracks({ ...tracks, [kind]: asset });
          }}
        />
        <label className="check-label">
          <Checkbox
            disabled={busy || !file}
            checked={rights}
            onCheckedChange={(v) => setRights(v === true)}
          />
          <span>{t("I have the right to use this clip.", "Маю право використовувати цей кліп.")}</span>
        </label>
        {busy && <progress className="upload-progress" value={progress} max={1} />}
        {error && (
          <p className="inline-error" role="alert">
            {message(error)}
          </p>
        )}
        <Button disabled={!clip || !rights || busy} onClick={upload}>
          {busy ? <LoaderCircle className="spin" /> : <Upload />}
          {busy
            ? t("Uploading", "Завантажуємо") + " " + Math.floor(progress * 100) + "%"
            : t("Open scene editor", "До редактора сцени")}
        </Button>
        {busy && (
          <Button variant="ghost" onClick={() => cancel.current?.abort()}>
            {t("Cancel", "Скасувати")}
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function TemplateEditor({
  initial,
  preview,
  ai,
  onClose,
  onSaved,
  leaveGuard,
}: {
  initial: Scene;
  preview?: { video: string; reference?: string };
  ai: boolean;
  onClose: () => void;
  onSaved: (scene: Scene) => void;
  leaveGuard?: RefObject<((proceed: () => void) => void) | null>;
}) {
  const { t, label, message } = useLocale();
  const [progress, setProgress] = useState(0);
  const [base] = useState(() => editableScene(initial));
  const [scene, setScene] = useState(base);
  const [action, setAction] = useState<"save" | "audio" | "transcribe" | "import" | null>(null);
  const [error, setError] = useState("");
  const [leave, setLeave] = useState<(() => void) | null>(null);
  const [pending, setPending] = useState<(ReturnType<typeof fitCues> & { language?: string }) | null>(null);
  const [undo, setUndo] = useState<Scene[]>([]);
  const [redo, setRedo] = useState<Scene[]>([]);
  const group = useRef<string | undefined>(undefined);
  const srtRef = useRef<HTMLInputElement>(null);
  const [selectedId, setSelectedId] = useState<string | undefined>(base.lines[0]?.id);
  const selected = scene.lines.find((l) => l.id === selectedId) ?? scene.lines[0];
  const index = selected ? scene.lines.indexOf(selected) : -1;
  const [settings, setSettings] = useState(false);
  const [subtitles, setSubtitles] = useState(false);
  const [cast, setCast] = useState(false);
  const [useVoice, setUseVoice] = useState(true);
  const [query, setQuery] = useState("");
  const timeline = useRef<TimelineHandle>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const busy = action !== null;
  const dirty = !initial.id || scene !== base;
  const validRange =
    scene.offset >= 0 && scene.offset <= 3600 && scene.duration >= 1 && scene.duration <= maxSeconds;
  const validScript =
    scene.lines.length > 0 &&
    scene.lines.every((line) => validTiming(line, scene.duration) && line.text.trim());
  const clipScene = validRange ? scene : { ...scene, duration: base.duration, offset: base.offset };
  const previewScene = preview ? { ...clipScene, video: preview.video } : clipScene;
  const reference = scene.reference === initial.reference ? preview?.reference ?? scene.reference : scene.reference;
  const voice = useVoice ? reference : undefined;
  const player = useEditorPlayer(clipScene.offset, clipScene.duration, voice, setError);
  const { videoRef, stop: stopPreview, jump, position, playing } = player;
  const actor = scene.characters.find((c) => c.id === selected?.characterId) ?? scene.characters[0];
  const visibleCue =
    selected && (playing === "selection" || (selected.start <= position && position < selected.end))
      ? selected
      : scene.lines.find((l) => position >= l.start && position < l.end);
  const captionActor = scene.characters.find((c) => c.id === visibleCue?.characterId);
  const [mark, setMark] = useState<number | null>(null);
  function select(line: Line, reveal = true) {
    group.current = undefined;
    setSelectedId(line.id);
    setMark(null);
    if (reveal) {
      jump(line.start);
      timeline.current?.reveal(line);
    }
  }

  function editText() {
    requestAnimationFrame(() => textRef.current?.focus({ preventScroll: true }));
  }

  function commit(range: Interval, original?: Line) {
    if (!validRange)
      return fail(
        t("Check the clip length in scene settings.", "Перевір тривалість у налаштуваннях сцени."),
        "clip-length",
      );
    if (!original && scene.lines.length >= maxLines)
      return fail(t("This scene already has 1,000 lines.", "У сцені вже є 1000 реплік."));
    const line: Line = {
      ...(original ?? { id: crypto.randomUUID(), characterId: actor.id, text: "" }),
      ...range,
    };
    const lines = (
      original ? scene.lines.map((l) => (l.id === original.id ? line : l)) : [...scene.lines, line]
    ).sort((a, b) => a.start - b.start);
    const keepPlaying = playing === "scene" && !original;
    change({ lines }, undefined, keepPlaying);
    setQuery("");
    select(line, !keepPlaying);
    if (!original) editText();
  }

  function addAtCursor() {
    commit(lineAtCursor(position, scene.duration, scene.lines));
  }
  function markRange() {
    if (mark === null) {
      setMark(position);
      return;
    }
    if (Math.abs(position - mark) < 0.1) {
      setError(
        t("Move the playhead to the other end of the line.", "Перемісти курсор до іншої межі репліки."),
      );
      return;
    }
    commit(dragInterval("draw", { start: mark, end: position }, mark, position, scene.duration));
  }

  function removeLine() {
    if (!selected) return;
    const lines = scene.lines.filter((l) => l.id !== selected.id);
    change({ lines });
    const next = lines[Math.min(index, lines.length - 1)];
    if (next) select(next);
    else setSelectedId(undefined);
  }
  function addCharacter() {
    if (scene.characters.length >= 12) return;
    const i = scene.characters.length;
    const added = {
      id: crypto.randomUUID(),
      name: t("Character", "Персонаж") + " " + (i + 1),
      color: [
        "#a78bfa",
        "#fbbf24",
        "#67e4cb",
        "#fb7185",
        "#7db5ff",
        "#f59ae5",
        "#c0eb74",
        "#ff9f66",
        "#8adced",
        "#cbacf7",
        "#ffbfab",
        "#e6ef99",
      ][i],
    };
    change({
      characters: [...scene.characters, added],
      lines: scene.lines.map((l) => (l.id === selected?.id ? { ...l, characterId: added.id } : l)),
    });
    setCast(true);
    requestAnimationFrame(() => {
      const input = document.getElementById("character-" + i) as HTMLInputElement | null;
      input?.focus();
      input?.select();
    });
  }
  function split(line: Line) {
    const mid =
      position >= line.start + 0.1 && position <= line.end - 0.1
        ? Math.round(position * 1000) / 1000
        : Math.round((line.start + line.end) * 500) / 1000;
    const words = line.text.trim().split(/\s+/);
    const cut = Math.max(1, Math.round((words.length * (mid - line.start)) / (line.end - line.start)));
    const second = { ...line, id: crypto.randomUUID(), start: mid, text: words.slice(cut).join(" ") };
    const lines = scene.lines.flatMap((l) =>
      l === line ? [{ ...line, end: mid, text: words.slice(0, cut).join(" ") }, second] : [l],
    );
    change({ lines: lines.sort((a, b) => a.start - b.start) });
    select(second);
    editText();
  }
  function mergeNext() {
    const next = scene.lines[index + 1];
    if (!selected || !next) return;
    const joined = {
      ...selected,
      end: Math.max(selected.end, next.end),
      text: [selected.text, next.text].join(" ").trim(),
    };
    change({ lines: scene.lines.filter((l) => l !== next).map((l) => (l === selected ? joined : l)) });
    select(joined);
  }

  function change(patch: Partial<Scene>, field?: string, keepPlaying = false) {
    if (!keepPlaying) stopPreview();
    if (!field || field !== group.current) setUndo((history) => [...history.slice(-49), scene]);
    group.current = field;
    setRedo([]);
    setError("");
    setScene((s) => ({ ...s, ...patch }));
  }

  function restore(back: boolean) {
    const history = back ? undo : redo;
    if (!history.length || busy) return;
    stopPreview();
    setError("");
    group.current = undefined;
    (back ? setRedo : setUndo)((stack) => [...stack, scene]);
    (back ? setUndo : setRedo)(history.slice(0, -1));
    const previous = history[history.length - 1];
    const unchanged = new Set(scene.lines);
    const changed = previous.lines.find((l) => !unchanged.has(l));
    const target = changed ?? previous.lines.find((l) => l.id === selected?.id) ?? previous.lines[0];
    setScene(previous);
    setMark(null);
    if (target) select(target);
    else setSelectedId(undefined);
  }

  const updateLine = (id: string, patch: Partial<Line>) =>
    change(
      {
        lines: scene.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)),
      },
      `${id}-${Object.keys(patch)[0]}`,
      patch.start === undefined && patch.end === undefined,
    );

  useImperativeHandle(
    leaveGuard,
    () => (proceed: () => void) => {
      if (busy) return;
      if (dirty) setLeave(() => proceed);
      else proceed();
    },
    [busy, dirty],
  );

  useEffect(() => {
    if (!dirty && !busy) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);

  const lineButtons = useMemo(() => {
    const q = query.trim().toLowerCase();
    return scene.lines
      .map((l, i) => {
        const character = scene.characters.find((c) => c.id === l.characterId);
        if (q && ![i + 1, character?.name, l.text, time(l.start)].join(" ").toLowerCase().includes(q))
          return null;
        return (
          <button key={l.id} data-id={l.id} aria-current={l.id === selected?.id}>
            <time>{time(l.start)}</time>
            <span>
              <b style={{ color: character?.color }}>{character?.name}</b>
              <span>{l.text || t("Untitled line", "Без тексту")}</span>
            </span>
          </button>
        );
      })
      .filter(Boolean);
  }, [scene.lines, scene.characters, selected?.id, query, t]);
  useEffect(() => {
    const el = document.querySelector<HTMLElement>(".cut-lines [aria-current=true]");
    const list = el?.parentElement;
    if (
      el &&
      list &&
      (el.offsetTop < list.scrollTop || el.offsetTop + el.offsetHeight > list.scrollTop + list.clientHeight)
    )
      list.scrollTop = Math.max(0, el.offsetTop - list.clientHeight / 3);
  }, [selected?.id, index, query]);

  const onShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (
      busy ||
      event.altKey ||
      event.repeat ||
      document.querySelector('[role="dialog"]') ||
      (event.target as Element)?.closest?.("input,textarea,select,[contenteditable=true],[role=combobox]")
    )
      return;
    if (event.ctrlKey || event.metaKey) {
      if (event.code !== "KeyZ") return;
      restore(!event.shiftKey);
    } else if (event.code === "Space") {
      if ((event.target as Element)?.closest?.("button")) return;
      if (playing) stopPreview();
      else void player.play();
    } else if (event.code === "Escape" && mark !== null) setMark(null);
    else if (event.code === "KeyI") setMark(position);
    else if (event.code === "KeyO" && mark !== null) markRange();
    else if (event.code === "Delete") removeLine();
    else return;
    event.preventDefault();
  });
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => onShortcut(event);
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  function fail(text: string, id?: string) {
    setError(text);
    if (id === "scene-title") document.getElementById(id)?.focus();
    if (id?.startsWith("character-")) {
      setCast(true);
      requestAnimationFrame(() => document.getElementById(id)?.focus());
    }
    if (id?.startsWith("clip-")) {
      setSettings(true);
      requestAnimationFrame(() => {
        const field = document.getElementById(id);
        const details = field?.closest("details");
        if (details) details.open = true;
        field?.focus();
      });
    }
    const lineNumber = /^(text|start)-(\d+)$/.exec(id ?? "");
    if (lineNumber) {
      setQuery("");
      const line = scene.lines[Number(lineNumber[2])];
      select(line);
      if (lineNumber[1] === "text") editText();
    }
  }

  async function save() {
    if (busy) return;
    stopPreview();
    setError("");
    if (scene.title.trim().length < 2)
      return fail(
        t("Enter a title with at least two characters.", "Назва має містити щонайменше два символи."),
        "scene-title",
      );
    const unnamed = scene.characters.findIndex((c) => !c.name.trim());
    if (unnamed >= 0)
      return fail(t("Give every character a name.", "Дай ім’я кожному персонажу."), `character-${unnamed}`);
    if (!validRange)
      return fail(
        t(
          "Set the start between 0 and 3600 s and the duration between 1 and 1800 s.",
          "Початок має бути від 0 до 3600 с, тривалість від 1 до 1800 с.",
        ),
        "clip-start",
      );
    const sourceDuration = videoRef.current?.duration;
    const limit =
      sourceDuration && Number.isFinite(sourceDuration)
        ? sourceDuration
        : !initial.id
          ? initial.duration
          : undefined;
    if (limit && scene.offset + scene.duration > limit + 0.01)
      return fail(
        t(
          `The clip extends beyond the source video (${limit.toFixed(2)} s).`,
          `Кінець фрагмента виходить за межі відео (${limit.toFixed(2)} с).`,
        ),
        "clip-length",
      );
    if (!scene.lines.length)
      return fail(
        t(
          "Drag on the waveform to add a line or import subtitles.",
          "Виділи репліку на хвилі або імпортуй субтитри.",
        ),
      );
    const invalid = scene.lines.findIndex((l) => !validTiming(l, scene.duration) || !l.text.trim());
    if (invalid >= 0) {
      const missing = !scene.lines[invalid].text.trim();
      return fail(
        missing
          ? t(`Add text to line ${invalid + 1}.`, `Введи текст репліки ${invalid + 1}.`)
          : t(`Check the timing of line ${invalid + 1}.`, `Перевір час репліки ${invalid + 1}.`),
        `${missing ? "text" : "start"}-${invalid}`,
      );
    }
    const result = sceneSchema.safeParse(scene);
    if (!result.success) return fail(result.error.issues[0].message);
    setAction("save");
    try {
      const saved = await api<{ scene: Scene }>("templates", {
        ...result.data,
        lines: result.data.lines.sort((a, b) => a.start - b.start),
      });
      onSaved(saved.scene);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAction(null);
    }
  }

  function stageImport(lines: Line[], language?: string, offset = 0) {
    const result = fitCues(lines, scene.duration, offset);
    if (!result.lines.length)
      return fail(
        t("No lines fit this scene. Check the timestamps.", "У межах сцени немає реплік. Перевір таймінги."),
      );
    if (result.lines.length > maxLines || result.lines.some((l) => l.text.length > 1500))
      return fail(
        t(
          "Use up to 1,000 lines, with at most 1,500 characters per line.",
          "Ліміт — 1000 реплік, до 1500 символів у кожній.",
        ),
      );
    if (!scene.lines.length && !result.skipped && !result.trimmed) {
      change({ lines: result.lines, language: language || scene.language });
      select(result.lines[0]);
    } else setPending({ ...result, language });
  }

  async function transcribe() {
    const match = scene.video.match(/^\/api\/media\/(.+)/);
    if (!match || busy) return;
    setAction("transcribe");
    setError("");
    try {
      const result = await api<{ lines: Line[]; language?: string }>("transcribe", { mediaId: match[1] });
      if (!result.lines?.length) throw new Error("No speech was found. Add the lines manually.");
      stageImport(
        result.lines.map((l) => ({ ...l, characterId: scene.characters[0].id })),
        result.language,
        scene.offset,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAction(null);
    }
  }

  async function readSubtitles(file: File) {
    setError("");
    if (file.size > 1024 * 1024)
      return fail(t("Subtitle files must be 1 MB or smaller.", "Файл субтитрів має бути до 1 МБ."));
    setAction("import");
    try {
      const source = await file.text();
      const lines = parseSrt(source, scene.characters[0].id);
      if (!lines.length) return fail("No timed lines were found in this file.");
      if (source.split(/\r?\n/).filter((row) => row.includes("-->")).length !== lines.length)
        return fail(
          t(
            "Some cues could not be read. Check the subtitle format.",
            "Частину субтитрів не вдалося прочитати. Перевір формат файлу.",
          ),
        );
      stageImport(lines);
    } catch {
      fail(t("Couldn’t read this subtitle file.", "Не вдалося прочитати файл субтитрів."));
    } finally {
      setAction(null);
    }
  }
  return (
    <div
      className="editor-page"
      onBlur={() => {
        group.current = undefined;
      }}
    >
      <div className="editor-toolbar">
        <div className="view-heading">
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => (dirty ? setLeave(() => onClose) : onClose())}
          >
            <ArrowLeft />
            {t("Back", "Назад")}
          </Button>
          <Input
            id="scene-title"
            className="cut-name"
            aria-label={t("Scene title", "Назва сцени")}
            value={scene.title}
            maxLength={100}
            disabled={busy}
            onChange={(event) => change({ title: event.target.value }, "title")}
          />
          <Button
            size="icon"
            variant="ghost"
            title={t("Scene settings", "Налаштування сцени")}
            aria-label={t("Scene settings", "Налаштування сцени")}
            disabled={busy}
            onClick={() => {
              stopPreview();
              setSettings(true);
            }}
          >
            <Settings2 />
          </Button>
          <Button
            variant="ghost"
            className="cut-subtitles"
            aria-label={t("Subtitles", "Субтитри")}
            title={t("Subtitles", "Субтитри")}
            disabled={busy}
            onClick={() => {
              stopPreview();
              setSubtitles(true);
            }}
          >
            <Captions />
            <span>{t("Subtitles", "Субтитри")}</span>
          </Button>
          <div className="history-tools">
            <Button
              size="icon"
              variant="ghost"
              onClick={() => restore(true)}
              disabled={busy || !undo.length}
              aria-label={t("Undo", "Скасувати зміну")}
              title={t("Undo", "Скасувати зміну")}
            >
              <Undo2 />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              onClick={() => restore(false)}
              disabled={busy || !redo.length}
              aria-label={t("Redo", "Повторити зміну")}
              title={t("Redo", "Повторити зміну")}
            >
              <Redo2 />
            </Button>
          </div>
          <Button onClick={save} disabled={busy}>
            {action === "save" ? <LoaderCircle className="spin" /> : <Save />}
            {action === "save" ? t("Saving…", "Зберігаємо…") : t("Save scene", "Зберегти сцену")}
          </Button>
        </div>
        {error && (
          <div className="inline-error" role="alert">
            {message(error)}
          </div>
        )}
      </div>
      {(action === "transcribe" || action === "import") && (
        <p className="hint" role="status">
          {t("Importing dialogue…", "Імпортую репліки…")}
        </p>
      )}
      <div className="cut-workbench" inert={busy} aria-busy={busy}>
        <div className="cut-viewer">
          <SceneVideo scene={previewScene} videoRef={videoRef} onReady={player.onReady} showControls={false}>
            {player.ready && (
              <button
                className="cut-screen"
                aria-label={
                  playing
                    ? t("Pause preview", "Призупинити перегляд")
                    : t("Play preview", "Переглянути відео")
                }
                onClick={() => (playing ? stopPreview() : player.play())}
              >
                {!playing && (
                  <span>
                    <Play size={22} fill="currentColor" />
                  </span>
                )}
              </button>
            )}
            {visibleCue?.text && (
              <div className="cue-caption">
                <b style={{ color: captionActor?.color }}>{captionActor?.name}</b>
                <p>{visibleCue.text}</p>
              </div>
            )}
          </SceneVideo>
        </div>
        <div className="cut-inspector cut-panel">
          {selected ? (
            <>
              <div className="cut-title">
                <h2>
                  {t("Line", "Репліка")} {index + 1}
                </h2>
                <span className="cut-times">
                  {clipStamp(selected.start)} – {clipStamp(selected.end)}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="cut-delete"
                  onClick={removeLine}
                  title={t("Delete line", "Видалити репліку")}
                  aria-label={t("Delete line", "Видалити репліку")}
                >
                  <Trash2 />
                </Button>
              </div>
              <div className="cut-cast">
                <span style={{ background: actor.color }} />
                <select
                  aria-label={t("Character", "Персонаж")}
                  value={selected.characterId}
                  onChange={(e) => updateLine(selected.id, { characterId: e.target.value })}
                >
                  {scene.characters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t("Edit characters", "Редагувати персонажів")}
                  title={t("Edit characters", "Редагувати персонажів")}
                  onClick={() => setCast(true)}
                >
                  <Pencil />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t("Add character", "Додати персонажа")}
                  title={t("Add character", "Додати персонажа")}
                  disabled={scene.characters.length >= 12}
                  onClick={addCharacter}
                >
                  <UserPlus />
                </Button>
              </div>
              <Textarea
                ref={textRef}
                value={selected.text}
                onChange={(e) => updateLine(selected.id, { text: e.target.value })}
                maxLength={1500}
                placeholder={t("What does the character say?", "Введи текст репліки…")}
                aria-label={t("Dialogue", "Текст репліки")}
              />
              <div className="cut-actions">
                <Button
                  variant="secondary"
                  disabled={!player.ready || !validTiming(selected, clipScene.duration)}
                  onClick={() => player.play(selected)}
                >
                  {playing === "selection" ? <Pause /> : <Play />}
                  {playing === "selection" ? t("Pause", "Пауза") : t("Play line", "Слухати репліку")}
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-pressed={player.loop}
                  onClick={player.toggleLoop}
                  title={t("Loop line", "Повторювати репліку")}
                  aria-label={t("Loop line", "Повторювати репліку")}
                >
                  <Repeat2 />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => split(selected)}
                  disabled={scene.lines.length >= maxLines || selected.end - selected.start < 0.2}
                  title={t("Split at playhead or midpoint", "Розділити під курсором або навпіл")}
                  aria-label={t("Split line", "Розділити репліку")}
                >
                  <Scissors />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={mergeNext}
                  disabled={
                    !scene.lines[index + 1] ||
                    scene.lines[index + 1].text.length + selected.text.length >= 1500
                  }
                  title={t("Merge with next line", "Об’єднати з наступною")}
                  aria-label={t("Merge with next line", "Об’єднати з наступною")}
                >
                  <Merge />
                </Button>
              </div>
            </>
          ) : (
            <div className="cut-welcome">
              <AudioLines size={30} />
              <h2>{t("Select the first line", "Виділи першу репліку")}</h2>
              <p>
                {t(
                  "Drag across the waveform from the first word to the last. Then choose a character and type the line.",
                  "Проведи по звуковій хвилі від першого слова до останнього. Потім обери персонажа й введи текст.",
                )}
              </p>
              <Button onClick={addAtCursor} variant="secondary">
                <Plus />
                {t("Add at playhead", "Додати під курсором")}
              </Button>
            </div>
          )}
        </div>
        <div className="cut-script cut-panel">
          <div className="cut-title">
            <h2>
              {t("Script", "Сценарій")} <span>{scene.lines.length}</span>
            </h2>
            {scene.lines.length > 10 && (
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("Find line", "Пошук репліки")}
                aria-label={t("Find line", "Пошук репліки")}
              />
            )}
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("Add line", "Додати репліку")}
              title={t("Add at playhead", "Додати під курсором")}
              disabled={scene.lines.length >= maxLines}
              onClick={addAtCursor}
            >
              <Plus />
            </Button>
          </div>
          {scene.lines.length === 0 ? (
            <button className="cut-import" onClick={() => srtRef.current?.click()}>
              <Upload size={16} />
              {t("Import SRT or VTT", "Імпортувати SRT або VTT")}
            </button>
          ) : (
            <div
              className="cut-lines"
              onClick={(e) => {
                const id = (e.target as Element).closest("button")?.dataset.id;
                const line = scene.lines.find((l) => l.id === id);
                if (line) select(line);
              }}
            >
              {lineButtons.length ? lineButtons : <p>{t("No matching lines", "Немає збігів")}</p>}
            </div>
          )}
        </div>
        <Timeline
          scene={clipScene}
          selected={selected}
          position={position}
          playing={!!playing}
          source={voice || (previewScene.video.startsWith("/scenes/") ? player.catalogSource : previewScene.video)}
          handle={timeline}
          mark={mark}
          onSeek={jump}
          onSelect={(line) => select(line, false)}
          onCommit={commit}
        >
          <Button
            size="icon"
            className="cut-play"
            disabled={!player.ready}
            aria-label={playing ? t("Pause", "Пауза") : t("Play scene", "Відтворити сцену")}
            title={t("Play / pause · Space", "Пуск або пауза · Пробіл")}
            onClick={() => (playing ? stopPreview() : player.play())}
          >
            {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </Button>
          <div className="cut-clock">
            <b>{clipStamp(position)}</b> / {time(clipScene.duration)}
          </div>
          {scene.reference && (
            <select
              className="cut-source"
              aria-label={t("Audio source", "Джерело звуку")}
              value={voice ? "voice" : "video"}
              onChange={(e) => {
                stopPreview();
                setUseVoice(e.target.value === "voice");
              }}
            >
              <option value="voice">{t("Voice", "Голос")}</option>
              <option value="video">{t("Video audio", "Звук відео")}</option>
            </select>
          )}
          <Button
            variant="secondary"
            aria-pressed={mark !== null}
            className="cut-mark"
            onClick={markRange}
            title={
              mark !== null
                ? t("Mark end · O", "Позначити кінець · O")
                : t("Mark start · I", "Позначити початок · I")
            }
          >
            <Flag /> {mark !== null ? t("Set end", "Кінець") : t("Set start", "Початок")}
          </Button>
          {mark !== null && (
            <button
              className="cut-mark-cancel"
              onClick={() => setMark(null)}
              aria-label={t("Cancel start", "Скасувати початок")}
            >
              {time(mark)}
              <X size={14} />
            </button>
          )}
        </Timeline>
      </div>
      <input
        hidden
        ref={srtRef}
        type="file"
        accept=".srt,.vtt"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) {
            setSubtitles(false);
            void readSubtitles(file);
          }
        }}
      />

      <Dialog
        open={settings}
        onOpenChange={(open) => {
          if (!busy) setSettings(open);
        }}
      >
        <DialogContent className="cut-modal" showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>{t("Scene settings", "Налаштування сцени")}</DialogTitle>
            <DialogDescription>
              {t("Audio, visibility and clip details", "Звук, доступ і параметри відео")}
            </DialogDescription>
          </DialogHeader>
          <TrackFields
            tracks={scene}
            disabled={busy}
            onError={setError}
            onChange={async (kind, file) => {
              setError("");
              if (!file) return change({ [kind]: "" });
              setAction("audio");
              setProgress(0);
              try {
                change({ [kind]: (await uploadMedia(file, kind, {}, setProgress)).url });
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setAction(null);
              }
            }}
          />
          {action === "audio" && <progress className="upload-progress" value={progress} max={1} />}
          <details>
            <summary>{t("Details, visibility & timing", "Опис, доступ і тривалість")}</summary>
            <label className="field">
              {t("Description", "Опис")}
              <Textarea
                maxLength={1000}
                value={scene.description}
                onChange={(e) => change({ description: e.target.value }, "description")}
                placeholder={t("What is this scene about?", "Про що ця сцена?")}
              />
            </label>
            <div className="two-fields">
              <label className="field">
                {t("Genre", "Жанр")}
                <SelectField
                  label={t("Genre", "Жанр")}
                  value={scene.genre}
                  onChange={(v) => change({ genre: v })}
                  options={["Comedy", "Fantasy", "Sci-fi", "Adventure", "Drama", "Animation"].map(
                    (value) => ({ value, label: label(value) }),
                  )}
                />
              </label>
              <label className="field">
                {t("Difficulty", "Складність")}
                <SelectField
                  label={t("Difficulty", "Складність")}
                  value={scene.difficulty}
                  onChange={(v) => change({ difficulty: v })}
                  options={["Easy", "Medium", "Hard"].map((value) => ({ value, label: label(value) }))}
                />
              </label>
            </div>
            <div className="two-fields">
              <label className="field">
                {t("Language", "Мова")}
                <Input
                  maxLength={40}
                  list="scene-language-options"
                  value={scene.language}
                  onChange={(e) => change({ language: e.target.value }, "language")}
                />
                <datalist id="scene-language-options">
                  <option value="English">{t("English", "Англійська")}</option>
                  <option value="Українська">{t("Ukrainian", "Українська")}</option>
                </datalist>
              </label>
              <label className="field">
                {t("Visibility", "Доступ")}
                <SelectField
                  label={t("Template visibility", "Доступ до шаблону")}
                  value={scene.visibility || "private"}
                  onChange={(v) => change({ visibility: v })}
                  options={[
                    { value: "private", label: t("Only me", "Тільки я") },
                    { value: "unlisted", label: t("Anyone with the link", "За посиланням") },
                    { value: "public", label: t("In the library", "У бібліотеці") },
                  ]}
                />
              </label>
            </div>

            <div className="two-fields">
              <label className="field">
                {t("Clip start (seconds)", "Початок фрагмента, с")}
                <Input
                  type="number"
                  min={0}
                  max={3600}
                  step={0.1}
                  id="clip-start"
                  value={Number.isFinite(scene.offset) ? scene.offset : ""}
                  onChange={(e) => change({ offset: e.target.valueAsNumber }, "offset")}
                />
              </label>
              <label className="field">
                {t("Duration (seconds)", "Тривалість, с")}
                <Input
                  type="number"
                  min={1}
                  max={maxSeconds}
                  step={0.1}
                  id="clip-length"
                  value={Number.isFinite(scene.duration) ? scene.duration : ""}
                  onChange={(e) => change({ duration: e.target.valueAsNumber }, "duration")}
                />
              </label>
            </div>
          </details>

          {error && (
            <p role="alert" className="inline-error">
              {message(error)}
            </p>
          )}
          <Button onClick={() => setSettings(false)} disabled={busy}>
            {t("Done", "Готово")}
          </Button>
        </DialogContent>
      </Dialog>
      <Dialog open={cast} onOpenChange={setCast}>
        <DialogContent className="cut-modal">
          <DialogHeader>
            <DialogTitle>{t("Characters", "Персонажі")}</DialogTitle>
            <DialogDescription>
              {t(
                "A new character is assigned to the selected line.",
                "Новий персонаж отримає вибрану репліку.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="character-editor">
            {scene.characters.map((c, i) => (
              <div key={c.id}>
                <span className="character-dot" style={{ background: c.color }} />
                <Input
                  aria-label={`${t("Name of", "Ім’я")} ${c.name}`}
                  id={`character-${i}`}
                  aria-invalid={!c.name.trim()}
                  maxLength={60}
                  value={c.name}
                  onChange={(e) =>
                    change(
                      {
                        characters: scene.characters.map((x) =>
                          x.id === c.id ? { ...x, name: e.target.value } : x,
                        ),
                      },
                      c.id,
                    )
                  }
                />
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`${t("Remove", "Видалити")} ${c.name}`}
                  disabled={scene.characters.length === 1}
                  onClick={() => {
                    const remaining = scene.characters.filter((x) => x.id !== c.id);
                    change({
                      characters: remaining,
                      lines: scene.lines.map((l) =>
                        l.characterId === c.id ? { ...l, characterId: remaining[0].id } : l,
                      ),
                    });
                  }}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
          </div>

          <div className="button-row">
            <Button variant="secondary" disabled={scene.characters.length >= 12} onClick={addCharacter}>
              <UserPlus />
              {t("Add character", "Додати персонажа")}
            </Button>
            <Button
              disabled={scene.characters.some((c) => !c.name.trim())}
              onClick={() => {
                setCast(false);
                editText();
              }}
            >
              {t("Done", "Готово")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={subtitles} onOpenChange={setSubtitles}>
        <DialogContent className="cut-modal">
          <DialogHeader>
            <DialogTitle>{t("Subtitles", "Субтитри")}</DialogTitle>
            <DialogDescription>
              {t(
                "Load dialogue with timing, or save your script as subtitles.",
                "Завантаж репліки з таймінгами або збережи сценарій у вигляді субтитрів.",
              )}
            </DialogDescription>
          </DialogHeader>
          <Button onClick={() => srtRef.current?.click()} disabled={!validRange}>
            <Upload />
            {t("Import SRT or VTT", "Імпортувати SRT або VTT")}
          </Button>
          <Button
            variant="secondary"
            disabled={!validRange || !validScript}
            onClick={() =>
              download(new Blob([toSrt(scene.lines)], { type: "text/plain;charset=utf-8" }), "dubroom.srt")
            }
          >
            <Download />
            {t("Export SRT", "Експортувати SRT")}
          </Button>
          {ai && scene.video.startsWith("/api/media/") && (
            <div className="ai-strip">
              <Sparkles size={18} />
              <div>
                <b>{t("Automatic transcription", "Автотранскрипція")}</b>
                <small>
                  {ai
                    ? t(
                        "Sends your clip to OpenAI to transcribe dialogue and timing.",
                        "Надішле кліп в OpenAI для розпізнавання тексту й таймінгів.",
                      )
                    : t(
                        "Connect transcription to use this feature, or add lines manually or from an SRT file.",
                        "Потребує підключення AI. Можна працювати вручну або з SRT.",
                      )}
                </small>
              </div>
              <Button
                variant="secondary"
                disabled={!ai || busy || !validRange}
                onClick={() => {
                  setSubtitles(false);
                  void transcribe();
                }}
              >
                {action === "transcribe" ? t("Processing…", "Обробка…") : t("Transcribe", "Розпізнати")}
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!pending}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
      >
        {pending && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("Replace the script?", "Замінити репліки?")}</DialogTitle>
              <DialogDescription>
                {t(
                  `The new script has ${pending.lines.length} timed lines. All will start with ${scene.characters[0].name}. This replaces your current lines.`,
                  `Нових реплік — ${pending.lines.length}. Усі спочатку отримає ${scene.characters[0].name}. Поточні репліки буде замінено.`,
                )}
              </DialogDescription>
            </DialogHeader>
            {!!(pending.skipped || pending.trimmed) && (
              <p className="hint">
                {t(
                  `${pending.skipped} out-of-range or too-short cues skipped. ${pending.trimmed} trimmed to the clip.`,
                  `Поза межами сцени або закоротких — ${pending.skipped}. Обрізано за часом — ${pending.trimmed}.`,
                )}
              </p>
            )}
            <div className="button-row">
              <Button variant="secondary" onClick={() => setPending(null)}>
                {t("Cancel", "Скасувати")}
              </Button>
              <Button
                onClick={() => {
                  setQuery("");
                  select(pending.lines[0]);
                  change({ lines: pending.lines, language: pending.language || scene.language });
                  setPending(null);
                }}
              >
                <Check />
                {t("Replace lines", "Замінити репліки")}
              </Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
      <Dialog
        open={!!leave}
        onOpenChange={(open) => {
          if (!open) setLeave(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Leave the editor?", "Залишити редактор?")}</DialogTitle>
            <DialogDescription>
              {t(
                "You have unsaved changes. Save this scene to continue later.",
                "Тут є незбережені зміни. Збережи сцену, щоб продовжити пізніше.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="button-row">
            <Button
              onClick={() => {
                setLeave(null);
                void save();
              }}
            >
              {t("Save", "Зберегти")}
            </Button>
            <Button variant="secondary" onClick={() => leave?.()}>
              {t("Leave without saving", "Вийти без збереження")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
