"use client";
import { useEffect, useImperativeHandle, useRef, useState, type RefObject } from "react";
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
  ShieldCheck,
  LoaderCircle,
  Play,
  Pause,
  Undo2,
  Redo2,
  Check,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { SceneVideo, SelectField } from "./shared";
import { api } from "@/lib/api-client";
import { useLocale } from "@/lib/locale";
import { parseSrt, toSrt, sceneSchema } from "@/lib/domain";
import { download, seek } from "@/lib/audio";
import type { Scene, Line } from "@/lib/types";
import { editableScene, fitCues, nextCue, validTiming } from "@/lib/editor";
import "./editor.css";

const maxFileSize = 25 * 1024 * 1024;
type ClipInfo = { duration: number; poster: Blob | null; image: string };

async function inspectClip(file: File, signal: AbortSignal): Promise<ClipInfo> {
  const video = document.createElement("video");
  const url = URL.createObjectURL(file);
  try {
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = url;
    await seek(video, 0.1, signal);
    if (!video.videoWidth || !video.videoHeight)
      throw new Error("Не вдалося відкрити відео.");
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
    if (!Number.isFinite(duration) || duration > 120 || duration < 1)
      throw new Error("Обери кліп тривалістю від 1 до 120 секунд.");
    let poster: Blob | null = null;
    try {
      const canvas = document.createElement("canvas");
      const scale = 640 / Math.max(video.videoWidth, video.videoHeight);
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
      poster = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.8),
      );
    } catch {
      // The clip remains usable when poster extraction is unsupported.
    }
    return { duration, poster, image: poster ? URL.createObjectURL(poster) : "" };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

export function UploadScene({
  open,
  onClose,
  onUploaded,
}: {
  open: boolean;
  onClose: () => void;
  onUploaded: (scene: Scene) => void;
}) {
  const { t, message } = useLocale();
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
    inspectClip(file, controller.signal).then((info) => {
      image = info.image;
      if (!controller.signal.aborted) setClip(info);
      else if (image) URL.revokeObjectURL(image);
    }).catch((e) => {
      if (!controller.signal.aborted) {
        setError(e instanceof Error ? e.message : "Не вдалося відкрити відео.");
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
    setRights(false);
    setClip(null);
    setDragging(false);
    setFile(null);
    if (!candidate) return;
    // Some desktop file pickers return an empty MIME type for WebM.
    const ext = candidate.name.split(".").at(-1)?.toLowerCase();
    if ((!candidate.type || candidate.type === "application/octet-stream") && (ext === "webm" || ext === "mp4"))
      candidate = new File([candidate], candidate.name, { type: `video/${ext}` });
    if (!candidate.size || !["video/mp4", "video/webm"].includes(candidate.type.split(";")[0])) {
      setError(t("Обери непорожнє відео MP4 або WebM.", "Choose a non-empty MP4 or WebM video."));
    } else if (candidate.size > maxFileSize) {
      setError("Максимальний розмір кліпу — 25 МБ.");
    } else {
      setFile(candidate);
    }
  }

  async function upload() {
    if (!file || !clip || !rights || busy) return;
    setBusy(true);
    setError("");
    const { duration, poster } = clip;
    try {
      const data = new FormData();
      data.append("file", file);
      data.append("kind", "clip");
      data.append("duration", String(duration));
      const media = await api<{url: string}>("upload", data);
      let image = "";
      if (poster) {
        const f = new FormData();
        f.append("file", poster, "preview.jpg");
        f.append("kind", "thumb");
        try {
          image = (await api<{url: string}>("upload", f)).url;
        } catch {
          // A failed poster upload should not require uploading the video again.
        }
      }
      const filename = file.name.replace(/\.[^.]+$/, "").trim().slice(0, 100);
      const sceneDuration = Math.round(duration * 100) / 100;
      onUploaded({
        id: "",
        title: filename.length >= 2 ? filename : t("Моя сцена", "My scene"),
        description: "",
        genre: "Комедія",
        difficulty: "Легка",
        language: t("Українська", "English"),
        duration: sceneDuration,
        offset: 0,
        image,
        video: media.url,
        characters: [{ id: "c0", name: t("Персонаж 1", "Character 1"), color: "#a78bfa" }],
        lines: [
          {
            id: "l0",
            characterId: "c0",
            text: t("Твоя перша репліка", "Your first line"),
            start: 0,
            end: Math.min(4, sceneDuration),
          },
        ],
        tags: [t("Власна сцена", "Custom scene")],
        author: "",
        source: "",
        license: t("Авторський контент", "Original content"),
        version: 1,
        visibility: "private",
      });
      setFile(null);
      setClip(null);
      setRights(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не вдалося завантажити кліп.");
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
          <DialogTitle>{t("Нова сцена починається тут", "Create a scene")}</DialogTitle>
          <DialogDescription>
            {t("Завантаж короткий кліп. Далі додамо персонажів та репліки.", "Upload a short clip, then add characters and lines.")}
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
          ) : file && !clip ? <LoaderCircle className="spin" size={40} /> : <FileVideo size={40} />}
          <b>{file?.name || t("Обери або перетягни відео", "Choose or drop a video here")}</b>
          <span role="status">
            {clip && file
              ? `${clip.duration.toFixed(2)} ${t("с", "s")} · ${(file.size / 1024 / 1024).toFixed(2)} ${t("МБ", "MB")} · ${t("Змінити", "Change")}`
              : file ? t("Перевіряємо кліп…", "Checking clip…")
              : t("MP4 або WebM · 1–120 секунд · до 25 МБ", "MP4 or WebM · 1–120 seconds · up to 25 MB")}
          </span>
          <input
            className="sr-only"
            type="file"
            accept="video/mp4,video/webm"
            aria-label={t("Відеофайл", "Video file")}
            disabled={busy}
            onChange={(e) => {
              const next = e.target.files?.[0];
              if (next) choose(next);
              e.target.value = "";
            }}
          />
        </label>
        <label className="check-label">
          <Checkbox
            disabled={busy || !file}
            checked={rights}
            onCheckedChange={(v) => setRights(v === true)}
          />
          <span>{t("Маю право використовувати цей кліп.", "I have the right to use this clip.")}</span>
        </label>
        <p className="hint">
          <ShieldCheck size={16} />
          {t("Нові сцени приватні за замовчуванням.", "New scenes are private by default.")}
        </p>
        {error && (
          <p className="inline-error" role="alert">
            {message(error)}
          </p>
        )}
        <Button disabled={!clip || !rights || busy} onClick={upload}>
          {busy ? <LoaderCircle className="spin" /> : <Upload />}
          {busy ? t("Завантажуємо кліп…", "Uploading clip…") : t("До редактора сцени", "Open scene editor")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
function EditorPreview({ scene, videoRef, onJump, preview }: {
  scene: Scene;
  videoRef: RefObject<HTMLVideoElement | null>;
  onJump: (index: number) => void;
  preview: Line | null;
}) {
  const { t } = useLocale();
  const [time, setTime] = useState(0);
  const current = preview ? scene.lines.indexOf(preview) :
    scene.lines.findIndex((l) => l.start <= time && time < l.end);
  const cue = scene.lines[current];
  const speaker = scene.characters.find((c) => c.id === cue?.characterId);
  return (
    <div className="editor-monitor">
      <SceneVideo scene={scene} videoRef={videoRef} onTime={setTime} interactive>
        {cue && (
          <div className="cue-caption">
            <b style={{color: speaker?.color}}>{speaker?.name}</b>
            <p>{cue.text}</p>
          </div>
        )}
      </SceneVideo>
      <div className="cue-ruler">
        {scene.lines.map((line, index) => validTiming(line, scene.duration) && (
          <button
            key={line.id}
            type="button"
            style={{
              left: `${100 * line.start / scene.duration}%`,
              width: `${100 * (line.end - line.start) / scene.duration}%`,
              background: scene.characters.find((c) => c.id === line.characterId)?.color,
            }}
            aria-current={current === index}
            aria-label={t(`Перейти до репліки ${index + 1}`, `Jump to line ${index + 1}`)}
            title={`${index + 1} · ${line.text}`}
            onClick={() => {
              if (videoRef.current) {
                videoRef.current.pause();
                videoRef.current.currentTime = scene.offset + line.start;
              }
              onJump(index);
            }}
          />
        ))}
        <span style={{ left: `${100 * Math.min(1, time / scene.duration)}%` }} />
      </div>
    </div>
  );
}

export function TemplateEditor({
  initial,
  ai,
  onClose,
  onSaved,
  leaveGuard,
}: {
  initial: Scene;
  ai: boolean;
  onClose: () => void;
  onSaved: (scene: Scene) => void;
  leaveGuard?: RefObject<((proceed: () => void) => void) | null>;
}) {
  const { t, label, message } = useLocale();
  const [base] = useState(() => editableScene(initial));
  const [scene, setScene] = useState(base);
  const [action, setAction] = useState<"save" | "audio" | "transcribe" | "import" | null>(null);
  const [error, setError] = useState("");
  const [leave, setLeave] = useState<(() => void) | null>(null);
  const [pending, setPending] = useState<ReturnType<typeof fitCues> & { language?: string } | null>(null);
  const [undo, setUndo] = useState<Scene[]>([]);
  const [redo, setRedo] = useState<Scene[]>([]);
  const group = useRef<string | undefined>(undefined);
  const srtRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [preview, setPreview] = useState<Line | null>(null);
  const busy = action !== null;
  const dirty = !initial.id || scene !== base;
  const validRange = scene.offset >= 0 && scene.offset <= 3600 && scene.duration >= 1 && scene.duration <= 120;
  const validScript = scene.lines.every((line) => validTiming(line, scene.duration) && line.text.trim());
  const clipScene = validRange ? scene : { ...scene, duration: base.duration, offset: base.offset };

  function stopPreview() {
    if (preview) videoRef.current?.pause();
    setPreview(null);
  }

  function change(patch: Partial<Scene>, field?: string) {
    stopPreview();
    if (!field || field !== group.current)
      setUndo((history) => [...history.slice(-49), scene]);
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
    setScene(history[history.length - 1]);
  }

  const updateLine = (id: string, patch: Partial<Line>) =>
    change({
      lines: scene.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)),
    }, `${id}-${Object.keys(patch)[0]}`);

  useImperativeHandle(leaveGuard, () => (proceed: () => void) => {
    if (busy) return;
    if (dirty) setLeave(() => proceed);
    else proceed();
  }, [busy, dirty]);

  useEffect(() => {
    if (!dirty && !busy) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);

  useEffect(() => {
    const video = videoRef.current;
    if (video && video.readyState >= 1) {
      video.pause();
      video.currentTime = clipScene.offset;
    }
  }, [clipScene.offset]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !preview) return;
    const finish = () => setPreview(null);
    const check = () => {
      const current = video.currentTime - clipScene.offset;
      if (current >= preview.end || current < preview.start - 0.05)
        video.pause();
    };
    video.addEventListener("timeupdate", check);
    video.addEventListener("pause", finish);
    return () => {
      video.removeEventListener("timeupdate", check);
      video.removeEventListener("pause", finish);
    };
  }, [preview, clipScene.offset]);

  function focus(id: string) {
    const field = document.getElementById(id);
    const details = field?.closest("details");
    if (details) details.open = true;
    field?.scrollIntoView({ block: "center" });
    field?.focus({ preventScroll: true });
  }

  function fail(text: string, id?: string) {
    setError(text);
    if (id) focus(id);
  }

  async function playLine(line: Line) {
    const video = videoRef.current;
    if (!video) return;
    if (preview === line) return stopPreview();
    setError("");
    setPreview(line);
    if (video.getBoundingClientRect().top < 0)
      video.scrollIntoView({ block: "center" });
    try {
      video.currentTime = scene.offset + line.start;
      await video.play();
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setPreview(null);
      setError(t("Не вдалося відтворити репліку. Перевір відео.", "Couldn’t preview this line. Check the video."));
    }
  }

  async function save() {
    if (busy) return;
    stopPreview();
    setError("");
    if (scene.title.trim().length < 2)
      return fail(t("Назва має містити щонайменше два символи.", "Enter a title with at least two characters."), "scene-title");
    const unnamed = scene.characters.findIndex((c) => !c.name.trim());
    if (unnamed >= 0)
      return fail(t("Дай ім’я кожному персонажу.", "Give every character a name."), `character-${unnamed}`);
    if (!validRange)
      return fail(t("Початок має бути від 0 до 3600 с, тривалість від 1 до 120 с.", "Set the start between 0 and 3600 s and the duration between 1 and 120 s."), "clip-start");
    const sourceDuration = videoRef.current?.duration;
    const limit = sourceDuration && Number.isFinite(sourceDuration)
      ? sourceDuration : !initial.id ? initial.duration : undefined;
    if (limit && scene.offset + scene.duration > limit + 0.01)
      return fail(t(
        `Кінець фрагмента виходить за межі відео (${limit.toFixed(2)} с).`,
        `The clip extends beyond the source video (${limit.toFixed(2)} s).`,
      ), "clip-length");
    const invalid = scene.lines.findIndex((l) => !validTiming(l, scene.duration) || !l.text.trim());
    if (invalid >= 0) {
      const missing = !scene.lines[invalid].text.trim();
      return fail(missing
        ? t(`Введи текст репліки ${invalid + 1}.`, `Add text to line ${invalid + 1}.`)
        : t(`Перевір час репліки ${invalid + 1}.`, `Check the timing of line ${invalid + 1}.`),
        `${missing ? "text" : "start"}-${invalid}`);
    }
    const result = sceneSchema.safeParse(scene);
    if (!result.success) return fail(result.error.issues[0].message);
    setAction("save");
    try {
      const saved = await api<{ scene: Scene }>("templates", {
        ...result.data, lines: result.data.lines.sort((a, b) => a.start - b.start),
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
      return fail(t("У межах сцени немає реплік. Перевір таймінги.", "No lines fit this scene. Check the timestamps."));
    if (result.lines.length > 100 || result.lines.some((l) => l.text.length > 1500))
      return fail(t("Ліміт — 100 реплік, до 1500 символів у кожній.", "Use up to 100 lines, with at most 1,500 characters per line."));
    setPending({ ...result, language });
  }

  async function transcribe() {
    const match = scene.video.match(/^\/api\/media\/(.+)/);
    if (!match || busy) return;
    setAction("transcribe");
    setError("");
    try {
      const result = await api<{ lines: Line[]; language?: string }>("transcribe", { mediaId: match[1] });
      if (!result.lines?.length)
        throw new Error("Мовлення не знайдено. Додай репліки вручну.");
      stageImport(
        result.lines.map((l) => ({ ...l, characterId: scene.characters[0].id })),
        result.language, scene.offset,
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
      return fail(t("Файл субтитрів має бути до 1 МБ.", "Subtitle files must be 1 MB or smaller."));
    setAction("import");
    try {
      const source = await file.text();
      const lines = parseSrt(source, scene.characters[0].id);
      if (!lines.length) return fail("У файлі не знайдено реплік із таймінгами.");
      if (source.split(/\r?\n/).filter((row) => row.includes("-->")).length !== lines.length)
        return fail(t("Частину субтитрів не вдалося прочитати. Перевір формат файлу.", "Some cues could not be read. Check the subtitle format."));
      stageImport(lines);
    } catch {
      fail(t("Не вдалося прочитати файл субтитрів.", "Couldn’t read this subtitle file."));
    } finally {
      setAction(null);
    }
  }
  function split(line: Line) {
    const mid = Math.round((line.start + line.end) * 50) / 100;
    const words = line.text.split(" "),
      half = Math.ceil(words.length / 2);
    change({
      lines: scene.lines.flatMap((l) =>
        l.id === line.id
          ? [
              { ...line, end: mid, text: words.slice(0, half).join(" ") },
              {
                ...line,
                id: crypto.randomUUID(),
                start: mid,
                text: words.slice(half).join(" ") || t("Продовження репліки", "Line continued"),
              },
            ]
          : [l],
      ),
    });
  }
  return (
    <div className="editor-page" onBlur={() => { group.current = undefined; }}>
      <div className="editor-toolbar">
        <div className="view-heading">
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => (dirty ? setLeave(() => onClose) : onClose())}
          >
            <ArrowLeft />
            {t("Назад", "Back")}
          </Button>
          <h1 className="eyebrow">
            {t("РЕДАКТОР СЦЕНИ", "SCENE EDITOR")} · {scene.id ? `v${scene.version}` : t("НОВА СЦЕНА", "NEW SCENE")}
          </h1>
          <div className="history-tools">
            <Button size="icon" variant="ghost" onClick={() => restore(true)}
              disabled={busy || !undo.length} aria-label={t("Скасувати зміну", "Undo")}
              title={t("Скасувати зміну", "Undo")}><Undo2 /></Button>
            <Button size="icon" variant="ghost" onClick={() => restore(false)}
              disabled={busy || !redo.length} aria-label={t("Повторити зміну", "Redo")}
              title={t("Повторити зміну", "Redo")}><Redo2 /></Button>
          </div>
          <Button onClick={save} disabled={busy}>
            {action === "save" ? <LoaderCircle className="spin"/> : <Save />}
            {action === "save" ? t("Зберігаємо…", "Saving…") : t("Зберегти сцену", "Save scene")}
          </Button>
        </div>
        {error && (
          <div className="inline-error" role="alert">
            {message(error)}
          </div>
        )}
      </div>
      <div className="editor-layout" inert={busy} aria-busy={busy}>
        <div className="editor-preview">
          <EditorPreview scene={clipScene} videoRef={videoRef} preview={preview} onJump={(i) => focus(`text-${i}`)} />
          <div className="panel">
            <label className="field">
              {t("Назва сцени", "Scene title")}
              <Input
                id="scene-title"
                aria-invalid={scene.title.trim().length < 2}
                value={scene.title}
                onChange={(e) => change({ title: e.target.value }, "title")}
                maxLength={100}
              />
            </label>
            <label className="field">
              {t("Опис", "Description")}
              <Textarea
                maxLength={1000}
                value={scene.description}
                onChange={(e) => change({ description: e.target.value }, "description")}
                placeholder={t("Про що ця сцена?", "What is this scene about?")}
              />
            </label>
            <div className="two-fields">
              <label className="field">
                {t("Жанр", "Genre")}
                <SelectField
                  label={t("Жанр", "Genre")}
                  value={scene.genre}
                  onChange={(v) => change({ genre: v })}
                  options={[
                    "Комедія",
                    "Фентезі",
                    "Sci-fi",
                    "Пригоди",
                    "Драма",
                    "Анімація",
                  ].map((value) => ({ value, label: label(value) }))}
                />
              </label>
              <label className="field">
                {t("Складність", "Difficulty")}
                <SelectField
                  label={t("Складність", "Difficulty")}
                  value={scene.difficulty}
                  onChange={(v) => change({ difficulty: v })}
                  options={["Легка", "Середня", "Складна"].map((value) => ({ value, label: label(value) }))}
                />
              </label>
            </div>
            <div className="two-fields">
              <label className="field">
                {t("Мова", "Language")}
                <Input
                  maxLength={40}
                  list="scene-language-options"
                  value={scene.language}
                  onChange={(e) => change({ language: e.target.value }, "language")}
                />
                <datalist id="scene-language-options">
                  <option value="English">{t("Англійська", "English")}</option>
                  <option value="Українська">{t("Українська", "Ukrainian")}</option>
                </datalist>
              </label>
              <label className="field">
                {t("Доступ", "Visibility")}
                <SelectField
                  label={t("Доступ до шаблону", "Template visibility")}
                  value={scene.visibility || "private"}
                  onChange={(v) => change({ visibility: v })}
                  options={[
                    { value: "private", label: t("Тільки я", "Only me") },
                    { value: "unlisted", label: t("За посиланням", "Anyone with the link") },
                    { value: "public", label: t("У майстерні", "In the Workshop") },
                  ]}
                />
              </label>
            </div>
            <details>
              <summary>{t("Додаткові налаштування", "More settings")}</summary>
              <div className="two-fields">
                <label className="field">
                  {t("Початок фрагмента, с", "Clip start (seconds)")}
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
                  {t("Тривалість, с", "Duration (seconds)")}
                  <Input
                    type="number"
                    min={1}
                    max={120}
                    step={0.1}
                    id="clip-length"
                    value={Number.isFinite(scene.duration) ? scene.duration : ""}
                    onChange={(e) =>
                      change({ duration: e.target.valueAsNumber }, "duration")
                    }
                  />
                </label>
              </div>
              <label className="field">
                {t("Фонова доріжка без голосів", "Background track without dialogue")}
                <Input
                  aria-label={t("Фонова аудіодоріжка", "Background audio track")}
                  type="file"
                  accept="audio/webm,audio/mp4,audio/mpeg,audio/wav,audio/x-wav,audio/ogg"
                  disabled={busy}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    e.target.value = "";
                    if (file.size > maxFileSize) return fail(t("Максимум 25 МБ.", "The limit is 25 MB."));
                    setError("");
                    setAction("audio");
                    try {
                      const f = new FormData();
                      f.append("file", file);
                      f.append("kind", "background");
                      change({ background: (await api<{url: string}>("upload", f)).url });
                    } catch (e) {
                      setError((e as Error).message);
                    } finally {
                      setAction(null);
                    }
                  }}
                />
              </label>
              {action === "audio" && <p role="status">{t("Завантажуємо доріжку…", "Uploading track…")}</p>}
              {scene.background && (
                <>
                  <audio controls src={scene.background} />
                  <Button
                    variant="ghost"
                    onClick={() => change({ background: "" })}
                  >
                    {t("Прибрати фон", "Remove background track")}
                  </Button>
                </>
              )}
              <p className="hint">
                {t(
                  "Оригінальний звук не входить у фінальний мікс. Тут можна додати підготовлену музику та ефекти.",
                  "The final mix uses your recorded lines. Add a background track here to include music and sound effects.",
                )}
              </p>
            </details>
          </div>
        </div>
        <div className="editor-script">
          <div className="panel">
            <div className="panel-title">
              <h3>{t("Персонажі", "Characters")}</h3>
              <Button
                variant="ghost"
                size="sm"
                disabled={scene.characters.length >= 12}
                onClick={() =>
                  change({
                    characters: [
                      ...scene.characters,
                      {
                        id: crypto.randomUUID(),
                        name: `${t("Персонаж", "Character")} ${scene.characters.length + 1}`,
                        color: ["#fbbf24", "#6ee7b7", "#fb7185", "#a78bfa"][
                          scene.characters.length % 4
                        ],
                      },
                    ],
                  })
                }
              >
                <Plus />
                {t("Додати", "Add")}
              </Button>
            </div>
            <div className="character-editor">
              {scene.characters.map((c, i) => (
                <div key={c.id}>
                  <span
                    className="character-dot"
                    style={{ background: c.color }}
                  />
                  <Input
                    aria-label={`${t("Ім’я", "Name of")} ${c.name}`}
                    id={`character-${i}`}
                    aria-invalid={!c.name.trim()}
                    maxLength={60}
                    value={c.name}
                    onChange={(e) =>
                      change({
                        characters: scene.characters.map((x) =>
                          x.id === c.id ? { ...x, name: e.target.value } : x,
                        ),
                      }, c.id)
                    }
                  />
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`${t("Видалити", "Remove")} ${c.name}`}
                    disabled={scene.characters.length === 1}
                    onClick={() => {
                      const remaining = scene.characters.filter(
                        (x) => x.id !== c.id,
                      );
                      change({
                        characters: remaining,
                        lines: scene.lines.map((l) =>
                          l.characterId === c.id
                            ? { ...l, characterId: remaining[0].id }
                            : l,
                        ),
                      });
                    }}
                  >
                    <Trash2 />
                  </Button>
                </div>
              ))}
            </div>
          </div>
          <div className="panel script-panel">
            <div className="panel-title">
              <h3>
                {t("Репліки", "Lines")} <span className="count">{scene.lines.length}</span>
              </h3>
              <div className="button-row">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("Імпортувати SRT або VTT", "Import SRT or VTT")}
                  disabled={!validRange}
                  onClick={() => srtRef.current?.click()}
                >
                  <Upload />
                  SRT
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("Експортувати SRT", "Export SRT")}
                  disabled={!validRange || !validScript}
                  onClick={() =>
                    download(
                      new Blob([toSrt(scene.lines)], {
                        type: "text/plain;charset=utf-8",
                      }),
                      "dubroom.srt",
                    )
                  }
                >
                  <Download />
                  SRT
                </Button>
              </div>
            </div>
            <input
              hidden
              ref={srtRef}
              type="file"
              accept=".srt,.vtt"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void readSubtitles(file);
              }}
            />
            {scene.video.startsWith("/api/media/") && (
              <div className="ai-strip">
                <Sparkles size={18} />
                <div>
                  <b>{t("Автотранскрипція", "Automatic transcription")}</b>
                  <small>
                    {ai
                      ? t("Надішле кліп в OpenAI для розпізнавання тексту й таймінгів.", "Sends your clip to OpenAI to transcribe dialogue and timing.")
                      : t("Потребує підключення AI. Можна працювати вручну або з SRT.", "Connect transcription to use this feature, or add lines manually or from an SRT file.")}
                  </small>
                </div>
                <Button
                  variant="secondary"
                  disabled={!ai || busy || !validRange}
                  onClick={transcribe}
                >
                  {action === "transcribe" ? t("Обробка…", "Processing…") : t("Розпізнати", "Transcribe")}
                </Button>
              </div>
            )}
            <div className="editor-lines">
              {scene.lines.map((line, i) => (
                <div className="editor-line" key={line.id} data-playing={preview === line}>
                  <div className="line-top">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="play-cue"
                      disabled={!validRange || !validTiming(line, scene.duration)}
                      onClick={() => playLine(line)}
                      aria-label={preview === line ? t("Пауза", "Pause") : t(`Відтворити репліку ${i + 1}`, `Preview line ${i + 1}`)}
                    >
                      {preview === line ? <Pause /> : <Play />}
                    </Button>
                    <span className="line-number">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <SelectField
                      label={`${t("Персонаж репліки", "Character for line")} ${i + 1}`}
                      value={line.characterId}
                      onChange={(v) => updateLine(line.id, { characterId: v })}
                      options={scene.characters.map((c) => ({
                        value: c.id,
                        label: c.name,
                      }))}
                    />
                    <Input
                      aria-label={`${t("Початок репліки", "Start of line")} ${i + 1}`}
                      type="number"
                      min={0}
                      max={clipScene.duration}
                      step={0.1}
                      id={`start-${i}`}
                      aria-invalid={!validTiming(line, scene.duration)}
                      value={Number.isFinite(line.start) ? line.start : ""}
                      onChange={(e) =>
                        updateLine(line.id, { start: e.target.valueAsNumber })
                      }
                    />
                    <span>—</span>
                    <Input
                      aria-label={`${t("Кінець репліки", "End of line")} ${i + 1}`}
                      type="number"
                      min={0}
                      max={clipScene.duration}
                      step={0.1}
                      id={`end-${i}`}
                      aria-invalid={!validTiming(line, scene.duration)}
                      value={Number.isFinite(line.end) ? line.end : ""}
                      onChange={(e) =>
                        updateLine(line.id, { end: e.target.valueAsNumber })
                      }
                    />
                  </div>
                  <Textarea
                    aria-label={`${t("Текст репліки", "Text of line")} ${i + 1}`}
                    id={`text-${i}`}
                    aria-invalid={!line.text.trim()}
                    maxLength={1500}
                    placeholder={t("Введи текст репліки", "Enter dialogue")}
                    value={line.text}
                    onChange={(e) =>
                      updateLine(line.id, { text: e.target.value })
                    }
                  />
                  {!validTiming(line, scene.duration) && (
                    <small className="cue-warning">{t(
                      "Репліка має тривати від 0,1 с і вкладатися в межі сцени.",
                      "Allow at least 0.1 s and keep both timestamps within the scene.",
                    )}</small>
                  )}
                  <div className="line-tools">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => split(line)}
                      disabled={scene.lines.length >= 100 || !validTiming(line, scene.duration) || line.end - line.start < 0.4}
                    >
                      <Scissors />
                      {t("Розділити", "Split")}
                    </Button>
                    {i < scene.lines.length - 1 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={line.text.length + scene.lines[i + 1].text.length >= 1500}
                        onClick={() => {
                          const next = scene.lines[i + 1];
                          change({
                            lines: scene.lines
                              .filter((l) => l.id !== next.id)
                              .map((l) =>
                                l.id === line.id
                                  ? {
                                      ...l,
                                      text: `${l.text} ${next.text}`,
                                      start: Math.min(l.start, next.start),
                                      end: Math.max(l.end, next.end),
                                    }
                                  : l,
                              ),
                          });
                        }}
                      >
                        <Merge />
                        {t("Об’єднати", "Merge")}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`${t("Видалити репліку", "Remove line")} ${i + 1}`}
                      disabled={scene.lines.length === 1}
                      onClick={() =>
                        change({
                          lines: scene.lines.filter((l) => l.id !== line.id),
                        })
                      }
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
            <Button
              variant="secondary"
              className="full-width"
              disabled={scene.lines.length >= 100 || !validRange}
              onClick={() => {
                const id = crypto.randomUUID();
                const lines = [
                  ...scene.lines,
                  {
                    id,
                    characterId: scene.characters[0].id,
                    text: "",
                    ...nextCue(scene.lines, scene.duration),
                  },
                ].sort((a, b) => a.start - b.start);
                change({ lines });
                requestAnimationFrame(() => focus(`text-${lines.findIndex((line) => line.id === id)}`));
              }}
            >
              <Plus />
              {t("Додати репліку", "Add line")}
            </Button>
          </div>
          <p className="hint">
            {t(
              "Кожне збереження створює нову версію. Попередні озвучення збережуть свої репліки й таймінги.",
              "Saving creates a new version. Existing dubs keep their original lines and timings.",
            )}
          </p>
        </div>
      </div>
      <Dialog open={!!pending} onOpenChange={(open) => { if (!open) setPending(null); }}>
        {pending && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("Замінити репліки?", "Replace the script?")}</DialogTitle>
              <DialogDescription>
                {t(
                  `Нових реплік — ${pending.lines.length}. Усі спочатку отримає ${scene.characters[0].name}. Поточні репліки буде замінено.`,
                  `The new script has ${pending.lines.length} timed lines. All will start with ${scene.characters[0].name}. This replaces your current lines.`,
                )}
              </DialogDescription>
            </DialogHeader>
            {!!(pending.skipped || pending.trimmed) && <p className="hint">{t(
              `Поза межами сцени або закоротких — ${pending.skipped}. Обрізано за часом — ${pending.trimmed}.`,
              `${pending.skipped} out-of-range or too-short cues skipped. ${pending.trimmed} trimmed to the clip.`,
            )}</p>}
            <div className="button-row">
              <Button variant="secondary" onClick={() => setPending(null)}>{t("Скасувати", "Cancel")}</Button>
              <Button onClick={() => {
                change({ lines: pending.lines, language: pending.language || scene.language });
                setPending(null);
              }}><Check />{t("Замінити репліки", "Replace lines")}</Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
      <Dialog open={!!leave} onOpenChange={(open) => { if (!open) setLeave(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Залишити редактор?", "Leave the editor?")}</DialogTitle>
            <DialogDescription>
              {t("Тут є незбережені зміни. Збережи сцену, щоб продовжити пізніше.", "You have unsaved changes. Save this scene to continue later.")}
            </DialogDescription>
          </DialogHeader>
          <div className="button-row">
            <Button
              onClick={() => {
                setLeave(null);
                void save();
              }}
            >
              {t("Зберегти", "Save")}
            </Button>
            <Button variant="secondary" onClick={() => leave?.()}>
              {t("Вийти без збереження", "Leave without saving")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
