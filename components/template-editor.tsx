"use client";
import { useEffect, useRef, useState } from "react";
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
import { parseSrt, toSrt, sceneSchema } from "@/lib/domain";
import { download, seek } from "@/lib/audio";
import type { Scene, Line } from "@/lib/types";
export function UploadScene({
  open,
  onClose,
  onUploaded,
}: {
  open: boolean;
  onClose: () => void;
  onUploaded: (scene: Scene) => void;
}) {
  const [file, setFile] = useState<File | null>(null),
    [rights, setRights] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function upload() {
    if (!file || !rights) return;
    setBusy(true);
    setError("");
    let objectUrl = "";
    try {
      if (file.size > 25 * 1024 * 1024)
        throw new Error("Максимальний розмір кліпу — 25 МБ.");
      const video = document.createElement("video");
      video.muted = true;
      video.preload = "auto";
      objectUrl = URL.createObjectURL(file);
      video.src = objectUrl;
      await seek(video, 0.1);
      const duration = video.duration;
      if (!Number.isFinite(duration) || duration > 120 || duration < 1)
        throw new Error("Обери кліп тривалістю від 1 до 120 секунд.");
      const data = new FormData();
      data.append("file", file);
      data.append("kind", "clip");
      data.append("duration", String(duration));
      const media = await api("upload", data);
      let image = "";
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 640;
        canvas.height = Math.round(
          (640 * video.videoHeight) / video.videoWidth,
        );
        canvas
          .getContext("2d")!
          .drawImage(video, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>((r) =>
          canvas.toBlob(r, "image/jpeg", 0.8),
        );
        if (blob) {
          const f = new FormData();
          f.append(
            "file",
            new File([blob], "preview.jpg", { type: "image/jpeg" }),
          );
          f.append("kind", "thumb");
          image = (await api("upload", f)).url;
        }
      } catch {
        /* A clip remains usable when poster extraction is unsupported. */
      }
      video.removeAttribute("src");
      video.load();
      onUploaded({
        id: "",
        title: file.name.replace(/\.[^.]+$/, ""),
        description: "",
        genre: "Комедія",
        difficulty: "Легка",
        language: "Українська",
        duration: Math.round(duration * 100) / 100,
        offset: 0,
        image,
        video: media.url,
        characters: [{ id: "c0", name: "Персонаж 1", color: "#a78bfa" }],
        lines: [
          {
            id: "l0",
            characterId: "c0",
            text: "Твоя перша репліка",
            start: 0,
            end: Math.min(4, duration),
          },
        ],
        tags: ["Власна сцена"],
        author: "",
        source: "",
        license: "Авторський контент",
        version: 1,
        visibility: "private",
      });
      setFile(null);
      setRights(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не вдалося завантажити кліп.");
    } finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v && !busy) onClose();
      }}
    >
      <DialogContent className="upload-dialog">
        <DialogHeader>
          <DialogTitle>Нова сцена починається тут</DialogTitle>
          <DialogDescription>
            Завантаж короткий кліп. Далі додамо персонажів та репліки.
          </DialogDescription>
        </DialogHeader>
        <label className="upload-zone">
          <FileVideo size={40} />
          <b>{file ? file.name : "Обрати відео"}</b>
          <span>MP4 або WebM · до 120 секунд · до 25 МБ</span>
          <Input
            type="file"
            accept="video/mp4,video/webm"
            aria-label="Відеофайл"
            disabled={busy}
            onChange={(e) => {
              setFile(e.target.files?.[0] || null);
              setError("");
            }}
          />
        </label>
        <label className="check-label">
          <Checkbox
            checked={rights}
            onCheckedChange={(v) => setRights(v === true)}
          />
          <span>Маю право використовувати цей кліп.</span>
        </label>
        <p className="hint">
          <ShieldCheck size={16} />
          Нові сцени приватні за замовчуванням.
        </p>
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        <Button disabled={!file || !rights || busy} onClick={upload}>
          {busy ? <LoaderCircle className="spin" /> : <Upload />}
          {busy ? "Завантажуємо кліп…" : "До редактора сцени"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
export function TemplateEditor({
  initial,
  ai,
  onClose,
  onSaved,
}: {
  initial: Scene;
  ai: boolean;
  onClose: () => void;
  onSaved: (scene: Scene) => void;
}) {
  const [scene, setScene] = useState<Scene>(() => structuredClone(initial)),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false),
    [confirmLeave, setConfirmLeave] = useState(false);
  const srtRef = useRef<HTMLInputElement>(null);
  const change = (patch: Partial<Scene>) => {
    setScene((s) => ({ ...s, ...patch }));
    setDirty(true);
  };
  const updateLine = (id: string, patch: Partial<Line>) =>
    change({
      lines: scene.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)),
    });
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  async function save() {
    setError("");
    const result = sceneSchema.safeParse(scene);
    if (!result.success) {
      setError(
        result.error.issues[0].message +
          " Перевір початок і кінець кожної репліки.",
      );
      return;
    }
    setBusy(true);
    try {
      const result = await api("templates", scene);
      setDirty(false);
      onSaved(result.scene);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function transcribe() {
    const match = scene.video.match(/\/api\/media\/(.+)/);
    if (!match) return;
    setBusy(true);
    setError("");
    try {
      const result = await api("transcribe", { mediaId: match[1] });
      if (!result.lines?.length)
        throw new Error("Мовлення не знайдено. Додай репліки вручну.");
      change({
        lines: result.lines
          .filter((l: Line) => l.start < scene.duration)
          .map((l: Line) => ({ ...l, end: Math.min(l.end, scene.duration) })),
        characters: result.characters,
        language: result.language || scene.language,
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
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
                text: words.slice(half).join(" ") || "Продовження репліки",
              },
            ]
          : [l],
      ),
    });
  }
  return (
    <div className="editor-page">
      <div className="view-heading">
        <Button
          variant="ghost"
          onClick={() => (dirty ? setConfirmLeave(true) : onClose())}
        >
          <ArrowLeft />
          Workshop
        </Button>
        <span className="eyebrow">РЕДАКТОР СЦЕНИ · ВЕРСІЯ {scene.version}</span>
        <Button onClick={save} disabled={busy}>
          <Save />
          {busy ? "Зберігаємо…" : "Зберегти сцену"}
        </Button>
      </div>
      {error && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}
      <div className="editor-layout">
        <div className="editor-preview">
          <SceneVideo scene={scene} />
          <div className="panel">
            <label className="field">
              Назва сцени
              <Input
                value={scene.title}
                onChange={(e) => change({ title: e.target.value })}
                maxLength={100}
              />
            </label>
            <label className="field">
              Опис
              <Textarea
                value={scene.description}
                onChange={(e) => change({ description: e.target.value })}
                placeholder="Про що ця сцена?"
              />
            </label>
            <div className="two-fields">
              <label className="field">
                Жанр
                <SelectField
                  label="Жанр"
                  value={scene.genre}
                  onChange={(v) => change({ genre: v })}
                  options={[
                    "Комедія",
                    "Фентезі",
                    "Sci-fi",
                    "Пригоди",
                    "Драма",
                    "Анімація",
                  ]}
                />
              </label>
              <label className="field">
                Складність
                <SelectField
                  label="Складність"
                  value={scene.difficulty}
                  onChange={(v) => change({ difficulty: v })}
                  options={["Легка", "Середня", "Складна"]}
                />
              </label>
            </div>
            <div className="two-fields">
              <label className="field">
                Мова
                <Input
                  value={scene.language}
                  onChange={(e) => change({ language: e.target.value })}
                />
              </label>
              <label className="field">
                Доступ
                <SelectField
                  label="Доступ до шаблону"
                  value={scene.visibility || "private"}
                  onChange={(v) => change({ visibility: v })}
                  options={[
                    { value: "private", label: "Тільки я" },
                    { value: "unlisted", label: "За посиланням" },
                    { value: "public", label: "У Workshop" },
                  ]}
                />
              </label>
            </div>
            <details>
              <summary>Додаткові налаштування</summary>
              <div className="two-fields">
                <label className="field">
                  Початок фрагмента, с
                  <Input
                    type="number"
                    min={0}
                    max={3600}
                    step={0.1}
                    value={scene.offset}
                    onChange={(e) => change({ offset: Number(e.target.value) })}
                  />
                </label>
                <label className="field">
                  Тривалість, с
                  <Input
                    type="number"
                    min={1}
                    max={120}
                    step={0.1}
                    value={scene.duration}
                    onChange={(e) =>
                      change({ duration: Number(e.target.value) })
                    }
                  />
                </label>
              </div>
              <label className="field">
                Фонова доріжка без голосів
                <Input
                  aria-label="Фонова аудіодоріжка"
                  type="file"
                  accept="audio/*"
                  disabled={busy}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    setBusy(true);
                    try {
                      const f = new FormData();
                      f.append("file", file);
                      f.append("kind", "background");
                      change({ background: (await api("upload", f)).url });
                    } catch (e) {
                      setError((e as Error).message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                />
              </label>
              {scene.background && (
                <>
                  <audio controls src={scene.background} />
                  <Button
                    variant="ghost"
                    onClick={() => change({ background: "" })}
                  >
                    Прибрати фон
                  </Button>
                </>
              )}
              <p className="hint">
                Оригінальний звук не входить у фінальний мікс. Тут можна додати
                підготовлену музику та ефекти.
              </p>
            </details>
          </div>
        </div>
        <div className="editor-script">
          <div className="panel">
            <div className="panel-title">
              <h3>Персонажі</h3>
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
                        name: `Персонаж ${scene.characters.length + 1}`,
                        color: ["#fbbf24", "#6ee7b7", "#fb7185", "#a78bfa"][
                          scene.characters.length % 4
                        ],
                      },
                    ],
                  })
                }
              >
                <Plus />
                Додати
              </Button>
            </div>
            <div className="character-editor">
              {scene.characters.map((c) => (
                <div key={c.id}>
                  <span
                    className="character-dot"
                    style={{ background: c.color }}
                  />
                  <Input
                    aria-label={`Ім’я ${c.name}`}
                    value={c.name}
                    onChange={(e) =>
                      change({
                        characters: scene.characters.map((x) =>
                          x.id === c.id ? { ...x, name: e.target.value } : x,
                        ),
                      })
                    }
                  />
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Видалити ${c.name}`}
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
                Репліки <span className="count">{scene.lines.length}</span>
              </h3>
              <div className="button-row">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => srtRef.current?.click()}
                >
                  <Upload />
                  SRT
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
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
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const lines = parseSrt(
                  await file.text(),
                  scene.characters[0].id,
                );
                if (!lines.length)
                  setError("У файлі не знайдено реплік із таймінгами.");
                else {
                  change({ lines });
                  setError("");
                }
                e.target.value = "";
              }}
            />
            {scene.video.startsWith("/api/media/") && (
              <div className="ai-strip">
                <Sparkles size={18} />
                <div>
                  <b>Автотранскрипція</b>
                  <small>
                    {ai
                      ? "Розпізнає текст і таймінги. Персонажів призначаєш ти."
                      : "Потребує підключення AI. Можна працювати вручну або з SRT."}
                  </small>
                </div>
                <Button
                  variant="secondary"
                  disabled={!ai || busy}
                  onClick={transcribe}
                >
                  {busy ? "Обробка…" : "Розпізнати"}
                </Button>
              </div>
            )}
            <div className="editor-lines">
              {scene.lines.map((line, i) => (
                <div className="editor-line" key={line.id}>
                  <div className="line-top">
                    <span className="line-number">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <SelectField
                      label={`Персонаж репліки ${i + 1}`}
                      value={line.characterId}
                      onChange={(v) => updateLine(line.id, { characterId: v })}
                      options={scene.characters.map((c) => ({
                        value: c.id,
                        label: c.name,
                      }))}
                    />
                    <Input
                      aria-label={`Початок репліки ${i + 1}`}
                      type="number"
                      min={0}
                      max={scene.duration}
                      step={0.1}
                      value={line.start}
                      onChange={(e) =>
                        updateLine(line.id, { start: Number(e.target.value) })
                      }
                    />
                    <span>—</span>
                    <Input
                      aria-label={`Кінець репліки ${i + 1}`}
                      type="number"
                      min={0}
                      max={scene.duration}
                      step={0.1}
                      value={line.end}
                      onChange={(e) =>
                        updateLine(line.id, { end: Number(e.target.value) })
                      }
                    />
                  </div>
                  <Textarea
                    aria-label={`Текст репліки ${i + 1}`}
                    value={line.text}
                    onChange={(e) =>
                      updateLine(line.id, { text: e.target.value })
                    }
                  />
                  <div className="line-tools">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => split(line)}
                      disabled={line.end - line.start < 0.4}
                    >
                      <Scissors />
                      Розділити
                    </Button>
                    {i < scene.lines.length - 1 && (
                      <Button
                        variant="ghost"
                        size="sm"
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
                        Об’єднати
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Видалити репліку ${i + 1}`}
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
              disabled={scene.lines.length >= 100}
              onClick={() => {
                const start = Math.min(
                  scene.duration - 0.5,
                  Math.max(0, ...scene.lines.map((l) => l.end)),
                );
                change({
                  lines: [
                    ...scene.lines,
                    {
                      id: crypto.randomUUID(),
                      characterId: scene.characters[0].id,
                      text: "Нова репліка",
                      start,
                      end: Math.min(scene.duration, start + 3),
                    },
                  ],
                });
              }}
            >
              <Plus />
              Додати репліку
            </Button>
          </div>
          <p className="hint">
            Кожне збереження створює нову версію. Попередні озвучення збережуть
            свої репліки й таймінги.
          </p>
        </div>
      </div>
      <Dialog open={confirmLeave} onOpenChange={setConfirmLeave}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Залишити редактор?</DialogTitle>
            <DialogDescription>
              Тут є незбережені зміни. Збережи сцену, щоб продовжити пізніше.
            </DialogDescription>
          </DialogHeader>
          <div className="button-row">
            <Button
              onClick={() => {
                setConfirmLeave(false);
                void save();
              }}
            >
              Зберегти
            </Button>
            <Button variant="secondary" onClick={onClose}>
              Вийти без збереження
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
