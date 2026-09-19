"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Users,
  Copy,
  Shuffle,
  Check,
  Mic2,
  Play,
  Pause,
  Square,
  ChevronLeft,
  ChevronRight,
  Star,
  RotateCcw,
  Send,
  Lock,
  Unlock,
  Crown,
  Volume2,
  Download,
  Clapperboard,
  CheckCircle2,
  AlertCircle,
  LoaderCircle,
  Radio,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { Slider } from "@/components/ui/slider";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { MicCheck } from "./mic-check";
import { Busy, SceneVideo, SelectField } from "./shared";
import { api } from "@/lib/api-client";
import { balance, workload } from "@/lib/domain";
import { time } from "@/lib/scenes";
import {
  download,
  mixedAudio,
  pause,
  pendingDelete,
  pendingList,
  pendingSave,
  recordAudio,
  renderVideo,
  seek,
  wav,
  type PendingTake,
} from "@/lib/audio";
import type { Session, User, Scene } from "@/lib/types";
export function Room({
  id,
  invite,
  user,
  onExit,
  onRematch,
  onPublished,
}: {
  id: string;
  invite?: string;
  user: User;
  onExit: () => void;
  onRematch: (s: Scene) => void;
  onPublished: (id: string) => void;
}) {
  const [session, setSession] = useState<Session | null>(null),
    [error, setError] = useState(""),
    [connection, setConnection] = useState(true),
    [working, setWorking] = useState(false),
    [inviteUrl, setInviteUrl] = useState("");
  const [message, setMessage] = useState(""),
    [stream, setStream] = useState<MediaStream | null>(null);
  const [activeId, setActiveId] = useState(""),
    [onlyMine, setOnlyMine] = useState(false),
    [recording, setRecording] = useState(false),
    [countdown, setCountdown] = useState<number | null>(null),
    [recordProgress, setRecordProgress] = useState(0),
    [currentTime, setCurrentTime] = useState(0),
    [pending, setPending] = useState<PendingTake[]>([]),
    [status, setStatus] = useState("Усі зміни збережено"),
    [exporting, setExporting] = useState(false),
    [exportProgress, setExportProgress] = useState(0),
    [exportBlob, setExportBlob] = useState<Blob | null>(null),
    [background, setBackground] = useState(0.4),
    [publishOpen, setPublishOpen] = useState(false),
    [visibility, setVisibility] = useState("private"),
    [publishTitle, setPublishTitle] = useState(""),
    [copyLabel, setCopyLabel] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null),
    premiereRef = useRef<HTMLVideoElement>(null),
    abort = useRef<AbortController | null>(null),
    exportAbort = useRef<AbortController | null>(null),
    lastLive = useRef(0),
    chatEnd = useRef<HTMLDivElement>(null),
    mounted = useRef(true),
    fetchSeq = useRef(0),
    pendingRef = useRef<PendingTake[]>([]);
  pendingRef.current = pending;
  const refresh = useCallback(async () => {
    const seq = ++fetchSeq.current;
    try {
      const data = await api<Session>(`sessions/${id}`);
      if (mounted.current && seq === fetchSeq.current) {
        setSession(data);
        setConnection(true);
      }
      return data;
    } catch (e) {
      if (mounted.current && seq === fetchSeq.current) setConnection(false);
      throw e;
    }
  }, [id]);
  useEffect(() => {
    mounted.current = true;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        await refresh();
      } catch {}
      if (!stop) timer = setTimeout(tick, 2500);
    };
    (async () => {
      try {
        if (invite) await api(`sessions/${id}/join`, { invite });
        await refresh();
        const local = await pendingList(id).catch(() => []);
        if (!stop) setPending(local);
      } catch (e) {
        if (!stop) setError((e as Error).message);
      }
      if (!stop) timer = setTimeout(tick, 2500);
    })();
    return () => {
      stop = true;
      mounted.current = false;
      clearTimeout(timer);
      abort.current?.abort();
      exportAbort.current?.abort();
    };
  }, [id, invite, refresh]);
  useEffect(() => {
    chatEnd.current?.scrollIntoView({ block: "nearest" });
  }, [session?.messages.length]);
  useEffect(() => {
    if (session && !session.snapshot.lines.some((l) => l.id === activeId))
      setActiveId(
        session.snapshot.lines.find(
          (l) => session.assignments[l.id] === user.id,
        )?.id || session.snapshot.lines[0].id,
      );
  }, [session, activeId, user.id]);
  useEffect(() => {
    const unload = (e: BeforeUnloadEvent) => {
      if (recording || exporting || pendingRef.current.length) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", unload);
    return () => window.removeEventListener("beforeunload", unload);
  }, [recording, exporting]);
  const handleStream = useCallback((s: MediaStream | null) => setStream(s), []);
  async function run(task: () => Promise<void>) {
    setError("");
    setWorking(true);
    try {
      await task();
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWorking(false);
    }
  }
  async function control(kind: string, extra: Record<string, unknown> = {}) {
    if (!session) return;
    await run(async () => {
      const next = await api<Session>(`sessions/${id}/control`, {
        kind,
        revision: session.revision,
        ...extra,
      });
      setSession(next);
    });
  }
  async function inviteFriends() {
    await run(async () => {
      const result = await api(`sessions/${id}/invite`, {});
      const url = new URL(window.location.origin);
      url.searchParams.set("room", id);
      url.searchParams.set("invite", result.invite);
      setInviteUrl(url.toString());
      try {
        await navigator.clipboard.writeText(url.toString());
        setCopyLabel(true);
        setTimeout(() => setCopyLabel(false), 2500);
      } catch {}
    });
  }
  async function send() {
    if (!message.trim()) return;
    const text = message;
    await run(async () => {
      await api(`sessions/${id}/chat`, { text });
      setMessage("");
    });
  }
  async function uploadTake(take: PendingTake) {
    if (take.lineId === "__live_backup") return;
    const f = new FormData();
    f.append(
      "file",
      new File(
        [take.blob],
        take.blob.type.includes("wav")
          ? "take.wav"
          : take.blob.type.includes("mp4")
            ? "take.m4a"
            : "take.webm",
        { type: take.blob.type },
      ),
    );
    f.append("lineId", take.lineId);
    f.append("id", take.id);
    f.append("duration", String(take.duration));
    await api(`sessions/${id}/takes`, f);
    await pendingDelete(take.id).catch(() => {});
    if (mounted.current)
      setPending((list) => list.filter((x) => x.id !== take.id));
  }
  async function saveTake(take: PendingTake) {
    setStatus("Зберігаємо запис…");
    await pendingSave(take).catch(() =>
      setError(
        "Локальна резервна копія недоступна. Не закривай вкладку до збереження на сервері.",
      ),
    );
    if (mounted.current)
      setPending((list) => [...list.filter((x) => x.id !== take.id), take]);
    await uploadTake(take);
    if (mounted.current) setStatus("Дубль збережено");
  }
  async function recordLine() {
    if (!session || !stream || recording) return;
    const line = session.snapshot.lines.find((l) => l.id === activeId);
    const video = videoRef.current;
    if (!line || !video) return;
    setError("");
    setRecording(true);
    setRecordProgress(0);
    abort.current = new AbortController();
    const signal = abort.current.signal;
    try {
      video.muted = true;
      video.pause();
      await seek(video, session.snapshot.offset + line.start);
      for (let i = 3; i > 0; i--) {
        setCountdown(i);
        await pause(700, signal);
      }
      setCountdown(null);
      const result = await recordAudio(
        stream,
        line.end - line.start,
        signal,
        setRecordProgress,
        () => video.play(),
      );
      video.pause();
      await saveTake({
        id: crypto.randomUUID(),
        sessionId: id,
        lineId: line.id,
        ...result,
      });
      await refresh();
    } catch (e) {
      video.pause();
      if ((e as Error).name !== "AbortError") {
        setError((e as Error).message);
        setStatus("Запис очікує збереження");
      }
    } finally {
      if (mounted.current) {
        setCountdown(null);
        setRecording(false);
        setRecordProgress(0);
      }
    }
  }
  async function recordLive(startAt: number, serverNow: number) {
    if (!session || !stream || !videoRef.current || recording) return;
    const scene = session.snapshot,
      video = videoRef.current;
    abort.current = new AbortController();
    const signal = abort.current.signal;
    setRecording(true);
    setError("");
    const localStart = Date.now() + startAt - serverNow;
    try {
      video.muted = true;
      video.pause();
      await seek(video, scene.offset);
      while (Date.now() < localStart) {
        setCountdown(Math.ceil((localStart - Date.now()) / 1000));
        await pause(80, signal);
      }
      if (Date.now() - localStart > 1500)
        throw new Error(
          "Не встигли підготувати відео. Ведучий може запустити сцену ще раз.",
        );
      setCountdown(null);
      const result = await recordAudio(
        stream,
        scene.duration,
        signal,
        setRecordProgress,
        () => video.play(),
      );
      video.pause();
      const context = new AudioContext();
      let buffer: AudioBuffer;
      try {
        buffer = await context.decodeAudioData(await result.blob.arrayBuffer());
      } finally {
        await context.close();
      }
      const slices = scene.lines
        .filter((l) => session.assignments[l.id] === user.id)
        .map((line) => ({
          id: crypto.randomUUID(),
          sessionId: id,
          lineId: line.id,
          duration: line.end - line.start,
          blob: wav(buffer, line.start, line.end),
        }));
      setPending((list) => [...list, ...slices]);
      let locallySaved = true;
      for (const take of slices) {
        try {
          await pendingSave(take);
        } catch {
          locallySaved = false;
        }
      }
      if (!locallySaved)
        setError(
          "Резервне збереження на пристрої недоступне. Не закривай вкладку до завершення завантаження.",
        );
      for (const take of slices) {
        try {
          await uploadTake(take);
        } catch (e) {
          setError((e as Error).message);
        }
      }
      await refresh();
    } catch (e) {
      video.pause();
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      if (mounted.current) {
        setRecording(false);
        setCountdown(null);
        setRecordProgress(0);
      }
    }
  }
  useEffect(() => {
    if (
      session?.phase === "studio" &&
      ["live", "blind"].includes(session.mode) &&
      session.play_at &&
      session.play_at !== lastLive.current &&
      stream
    ) {
      lastLive.current = session.play_at;
      void recordLive(session.play_at, session.server_now);
    }
  }, [session?.play_at, session?.phase, stream]);
  useEffect(() => {
    if (
      session?.phase !== "premiere" ||
      !session.play_at ||
      !premiereRef.current
    )
      return;
    const video = premiereRef.current;
    const delay = session.play_at - session.server_now;
    let cancelled = false;
    const timer = setTimeout(
      () => {
        if (cancelled) return;
        video.currentTime = Math.max(0, -delay / 1000);
        void video
          .play()
          .catch(() =>
            setError(
              "Натисни відтворення, щоб браузер дозволив звук прем’єри.",
            ),
          );
      },
      Math.max(0, delay),
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [session?.play_at, session?.phase]);
  async function exportVideo() {
    if (!session) return;
    setExporting(true);
    setError("");
    setExportProgress(0);
    setExportBlob(null);
    exportAbort.current = new AbortController();
    try {
      setStatus("Готуємо звук…");
      const mix = await mixedAudio(
        session,
        background,
        exportAbort.current.signal,
      );
      setStatus("Збираємо відео…");
      const blob = await renderVideo(
        session,
        mix,
        setExportProgress,
        exportAbort.current.signal,
      );
      setExportBlob(blob);
      const f = new FormData();
      f.append(
        "file",
        new File([blob], blob.type.includes("mp4") ? "dub.mp4" : "dub.webm", {
          type: blob.type,
        }),
      );
      f.append("revision", String(session.take_revision));
      setStatus("Зберігаємо фінальне відео…");
      await api(`sessions/${id}/render`, f);
      await refresh();
      setStatus("Готово до прем’єри");
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      setExporting(false);
    }
  }
  async function exportWav() {
    if (!session) return;
    await run(async () => {
      const mix = await mixedAudio(session, background);
      download(wav(mix), "dubroom-audio.wav");
    });
  }
  if (!session)
    return (
      <div>
        <Button variant="ghost" onClick={onExit}>
          <ArrowLeft />
          Мої озвучення
        </Button>
        {error ? (
          <div className="empty-state">
            <h3>Не вдалося відкрити кімнату</h3>
            <p>{error}</p>
            <Button
              onClick={() =>
                run(async () => {
                  if (invite) await api(`sessions/${id}/join`, { invite });
                  await refresh();
                })
              }
            >
              Повторити
            </Button>
          </div>
        ) : (
          <Busy text="Відкриваємо твою кімнату…" />
        )}
      </div>
    );
  const scene = session.snapshot,
    host = session.host_id === user.id,
    me = session.members.find((m) => m.user_id === user.id),
    approved = session.states.filter((s) => s.status === "approved").length,
    line = scene.lines.find((l) => l.id === activeId) || scene.lines[0],
    character = scene.characters.find((c) => c.id === line.characterId)!,
    lineTakes = session.takes.filter((t) => t.line_id === line.id),
    lineState = session.states.find((s) => s.line_id === line.id),
    myLine = session.assignments[line.id] === user.id,
    complete = approved === scene.lines.length,
    live = ["live", "blind"].includes(session.mode),
    cue =
      live && recording
        ? scene.lines.find(
            (l) => currentTime >= l.start - 0.3 && currentTime < l.end,
          )
        : line,
    cueCharacter = scene.characters.find((c) => c.id === cue?.characterId),
    timing = session.states
      .filter((s) => s.status === "approved")
      .map((s) => {
        const t = session.takes.find((t) => t.id === s.take_id),
          l = scene.lines.find((l) => l.id === s.line_id);
        return t && l
          ? Math.max(
              0,
              100 -
                (Math.abs(t.duration - (l.end - l.start)) / (l.end - l.start)) *
                  100,
            )
          : 0;
      }),
    timingScore = timing.length
      ? Math.round(timing.reduce((a, b) => a + b, 0) / timing.length)
      : 0;
  return (
    <div className="room-page">
      <div className="view-heading">
        <Button
          variant="ghost"
          onClick={onExit}
          disabled={recording || exporting}
        >
          <ArrowLeft />
          Мої озвучення
        </Button>
        <div className="room-steps">
          <span className={session.phase === "lobby" ? "active" : ""}>
            01 Кімната
          </span>
          <ChevronRight size={14} />
          <span className={session.phase === "studio" ? "active" : ""}>
            02 Студія
          </span>
          <ChevronRight size={14} />
          <span className={session.phase === "premiere" ? "active" : ""}>
            03 Прем’єра
          </span>
        </div>
        <span className={`connection ${connection ? "" : "offline"}`}>
          {connection ? "Підключено" : "Відновлюємо зв’язок…"}
        </span>
      </div>
      <div className="room-heading">
        <div>
          <div className="eyebrow">
            {session.phase === "lobby"
              ? "ЗБИРАЄМО АКТОРСЬКИЙ СКЛАД"
              : session.phase === "premiere"
                ? "ВАШ МОМЕНТ НАСТАВ"
                : "DUB STUDIO"}
          </div>
          <h1>{scene.title}</h1>
          <p>
            {time(scene.duration)} · {scene.characters.length} персонажі ·{" "}
            {scene.lines.length} реплік · версія {scene.version}
          </p>
        </div>
        {host && (
          <Button
            variant="secondary"
            onClick={inviteFriends}
            disabled={working}
          >
            <Copy />
            {copyLabel ? "Скопійовано" : "Запросити друзів"}
          </Button>
        )}
      </div>
      {inviteUrl && (
        <div className="invite-strip">
          <Input readOnly aria-label="Посилання-запрошення" value={inviteUrl} />
          <p>
            Нове запрошення замінює попереднє. Друзі мають мати доступ до цього
            сайту.
          </p>
        </div>
      )}
      {error && (
        <div className="inline-error" role="alert">
          <AlertCircle size={18} />
          {error}
          <button aria-label="Закрити помилку" onClick={() => setError("")}>
            ×
          </button>
        </div>
      )}
      <div className="room-layout">
        <div className="room-center">
          {session.phase !== "premiere" && (
            <MicCheck
              onStream={handleStream}
              compact
              locked={recording || exporting}
            />
          )}
          {session.phase === "lobby" ? (
            <>
              <div className="lobby-scene">
                <img src={scene.image || "/favicon.svg"} alt={scene.title} />
                <div>
                  <span className="pill">{scene.genre}</span>
                  <h2>Ця історія чекає на ваші голоси</h2>
                  <p>
                    Перевірте мікрофони, оберіть ролі та позначте готовність.
                  </p>
                </div>
              </div>
              <div className="panel">
                <div className="panel-title">
                  <h3>Хто кого озвучує?</h3>
                  <span className="count">
                    Баланс часу{" "}
                    {balance(
                      scene,
                      session.assignments,
                      session.members.map((m) => m.user_id),
                    )}
                    %
                  </span>
                </div>
                <div className="role-list">
                  {scene.characters.map((c) => {
                    const lines = scene.lines.filter(
                        (l) => l.characterId === c.id,
                      ),
                      w = workload(lines),
                      values = new Set(
                        lines.map((l) => session.assignments[l.id]),
                      );
                    return (
                      <div className="role-row" key={c.id}>
                        <span
                          className="role-avatar"
                          style={{ background: c.color + "22", color: c.color }}
                        >
                          {c.name.slice(0, 1)}
                        </span>
                        <div className="role-description">
                          <b>{c.name}</b>
                          <small>
                            {w.lines} реплік · {w.words} слів ·{" "}
                            {w.seconds.toFixed(1)} с
                          </small>
                        </div>
                        <SelectField
                          label={`Роль ${c.name}`}
                          value={
                            values.size === 1 && values.values().next().value
                              ? values.values().next().value!
                              : "unassigned"
                          }
                          disabled={!host || working}
                          options={[
                            {
                              value: "unassigned",
                              label:
                                values.size > 1
                                  ? "Розподілено по репліках"
                                  : "Обрати актора",
                            },
                            ...session.members.map((m) => ({
                              value: m.user_id,
                              label: m.name,
                            })),
                          ]}
                          onChange={(v) => {
                            if (v === "unassigned") return;
                            void control("assign", {
                              assignments: {
                                ...session.assignments,
                                ...Object.fromEntries(
                                  lines.map((l) => [l.id, v]),
                                ),
                              },
                            });
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
                {host && (
                  <div className="button-row role-actions">
                    <Button
                      variant="secondary"
                      onClick={() => control("shuffle")}
                      disabled={working}
                    >
                      <Shuffle />
                      Випадково й порівну
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => control("shuffle", { phrases: true })}
                      disabled={working}
                    >
                      Випадкові репліки
                    </Button>
                  </div>
                )}
              </div>
              <div className="panel">
                <div className="panel-title">
                  <h3>Як граємо?</h3>
                </div>
                <div className="mode-grid">
                  {[
                    {
                      id: "studio",
                      name: "Студія",
                      text: "Записуйте репліки й обирайте найкращі дублі.",
                      icon: Mic2,
                    },
                    {
                      id: "improv",
                      name: "Імпровізація",
                      text: "Персонажі й таймінги є. Слова вигадуйте самі.",
                      icon: Shuffle,
                    },
                    {
                      id: "live",
                      name: "Наживо",
                      text: "Один прохід без пауз. Репліки записуються разом.",
                      icon: Radio,
                    },
                    {
                      id: "blind",
                      name: "Наосліп",
                      text: "Наживо, а текст з’являється в останню мить.",
                      icon: Play,
                    },
                  ].map((m) => (
                    <button
                      key={m.id}
                      className={`mode-card ${session.mode === m.id ? "selected" : ""}`}
                      disabled={!host || working}
                      onClick={() => control("mode", { mode: m.id })}
                    >
                      <m.icon size={20} />
                      <b>{m.name}</b>
                      <span>{m.text}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="ready-bar">
                <label className="check-label">
                  <Checkbox
                    checked={!!me?.ready}
                    disabled={working || (!stream && !me?.ready)}
                    onCheckedChange={(v) =>
                      run(async () => {
                        await api(`sessions/${id}/ready`, {
                          ready: v === true,
                        });
                      })
                    }
                  />
                  <span>
                    {me?.ready
                      ? "Я готовий до запису"
                      : "Мікрофон перевірено, я готовий"}
                  </span>
                </label>
                {host ? (
                  <Button
                    disabled={working || !session.members.every((m) => m.ready)}
                    onClick={() => control("start")}
                  >
                    <Play />
                    Почати озвучення
                  </Button>
                ) : (
                  <span className="muted">Чекаємо на ведучого</span>
                )}
              </div>
            </>
          ) : session.phase === "studio" ? (
            <>
              <div className="studio-toolbar">
                <span className="pill">
                  <Mic2 size={14} />
                  {live
                    ? "НАЖИВО"
                    : session.mode === "improv"
                      ? "ІМПРОВІЗАЦІЯ"
                      : "СТУДІЯ"}
                </span>
                <span className="muted">
                  {approved} / {scene.lines.length} реплік підтверджено
                </span>
                {host && (
                  <Button
                    variant="ghost"
                    onClick={() => control("lobby")}
                    disabled={recording || exporting}
                  >
                    До ролей
                  </Button>
                )}
              </div>
              <SceneVideo
                scene={scene}
                videoRef={videoRef}
                onTime={setCurrentTime}
                disabled={recording || exporting}
              >
                <div
                  className={`studio-caption ${countdown !== null ? "counting" : ""}`}
                >
                  {countdown !== null ? (
                    <strong className="countdown">{countdown}</strong>
                  ) : cue ? (
                    <>
                      <span style={{ color: cueCharacter?.color }}>
                        {cueCharacter?.name}
                        {session.assignments[cue.id] === user.id
                          ? " · твоя репліка"
                          : ""}
                      </span>
                      <p>
                        {session.mode === "improv"
                          ? "Твоя уява. Твої слова."
                          : session.mode === "blind" &&
                              (!recording || currentTime < cue.start)
                            ? "Репліка з’явиться під час запису"
                            : cue.text}
                      </p>
                    </>
                  ) : recording ? (
                    <p>Наступна репліка вже скоро…</p>
                  ) : null}
                </div>
                {recording && (
                  <div className="recording-badge">
                    <span />
                    REC
                  </div>
                )}
              </SceneVideo>
              <div className="panel record-panel">
                <div className="record-heading">
                  <div>
                    <span
                      className="character-name"
                      style={{ color: character.color }}
                    >
                      {character.name}
                    </span>
                    <span className="muted">
                      Репліка {scene.lines.indexOf(line) + 1} ·{" "}
                      {time(line.start)} — {time(line.end)}
                    </span>
                  </div>
                  <span className="save-status">{status}</span>
                </div>
                {recording ? (
                  <>
                    <Progress value={recordProgress * 100} />
                    <Button
                      variant="destructive"
                      onClick={() => abort.current?.abort()}
                    >
                      <Square />
                      Скасувати запис
                    </Button>
                  </>
                ) : (
                  <div className="record-actions">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Попередня репліка"
                      disabled={scene.lines.indexOf(line) === 0}
                      onClick={() =>
                        setActiveId(
                          scene.lines[scene.lines.indexOf(line) - 1].id,
                        )
                      }
                    >
                      <ChevronLeft />
                    </Button>
                    {live ? (
                      <Button
                        disabled={!host || !stream || working}
                        onClick={() => control("play")}
                      >
                        <Radio />
                        Запустити спільний прохід
                      </Button>
                    ) : (
                      <Button
                        className="record-button"
                        disabled={!stream || !myLine || working || exporting}
                        onClick={recordLine}
                      >
                        <Mic2 />
                        {!myLine
                          ? "Репліка іншого актора"
                          : lineTakes.length
                            ? "Записати ще дубль"
                            : "Записати репліку"}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Наступна репліка"
                      disabled={
                        scene.lines.indexOf(line) === scene.lines.length - 1
                      }
                      onClick={() =>
                        setActiveId(
                          scene.lines[scene.lines.indexOf(line) + 1].id,
                        )
                      }
                    >
                      <ChevronRight />
                    </Button>
                  </div>
                )}
                {!stream && (
                  <p className="hint">
                    Увімкни мікрофон у блоці перевірки, щоб почати запис.
                  </p>
                )}
                {pending.length > 0 && (
                  <div className="pending-warning">
                    <b>{pending.length} записів очікують на збереження</b>
                    <Button
                      variant="secondary"
                      disabled={working}
                      onClick={() =>
                        run(async () => {
                          for (const t of pending) await uploadTake(t);
                          setStatus("Усі записи збережено");
                        })
                      }
                    >
                      Повторити збереження
                    </Button>
                    {pending.map((t) => (
                      <Button
                        key={t.id}
                        variant="ghost"
                        onClick={() =>
                          download(t.blob, `dubroom-backup-${t.lineId}.webm`)
                        }
                      >
                        Завантажити резервний дубль
                      </Button>
                    ))}
                  </div>
                )}
                <div className="takes-list">
                  {lineTakes.map((take, i) => (
                    <div
                      key={take.id}
                      className={`take-row ${lineState?.take_id === take.id ? "selected" : ""}`}
                    >
                      <span>Дубль {i + 1}</span>
                      <audio
                        controls
                        preload="none"
                        src={`/api/media/${take.media_id}`}
                      />
                      <span className="muted">
                        {take.duration.toFixed(1)} с
                      </span>
                      <Button
                        size="icon"
                        variant="ghost"
                        disabled={working || recording || (!myLine && !host)}
                        aria-label={`Обрати дубль ${i + 1}`}
                        onClick={() =>
                          run(async () => {
                            await api(`sessions/${id}/line`, {
                              lineId: line.id,
                              takeId: take.id,
                              status: "recorded",
                            });
                          })
                        }
                      >
                        <Star
                          fill={
                            lineState?.take_id === take.id
                              ? "currentColor"
                              : "none"
                          }
                        />
                      </Button>
                    </div>
                  ))}
                </div>
                {lineState?.take_id && (
                  <div className="button-row">
                    <Button
                      variant={
                        lineState.status === "approved"
                          ? "secondary"
                          : "default"
                      }
                      disabled={working || recording || (!myLine && !host)}
                      onClick={() =>
                        run(async () => {
                          await api(`sessions/${id}/line`, {
                            lineId: line.id,
                            takeId: lineState.take_id,
                            status: "approved",
                          });
                        })
                      }
                    >
                      <Check />
                      {lineState.status === "approved"
                        ? "Фінальний дубль підтверджено"
                        : "Підтвердити фінальний дубль"}
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={working || recording || (!myLine && !host)}
                      onClick={() =>
                        run(async () => {
                          await api(`sessions/${id}/line`, {
                            lineId: line.id,
                            takeId: lineState.take_id,
                            status: "retake",
                          });
                        })
                      }
                    >
                      <RotateCcw />
                      Перезаписати пізніше
                    </Button>
                  </div>
                )}
              </div>
              <div className="studio-lower">
                <div className="panel line-list-panel">
                  <div className="panel-title">
                    <h3>Сценарій</h3>
                    <label className="check-label">
                      <Checkbox
                        checked={onlyMine}
                        onCheckedChange={(v) => setOnlyMine(v === true)}
                      />
                      <span>Тільки мої</span>
                    </label>
                  </div>
                  <div className="line-list">
                    {scene.lines
                      .filter(
                        (l) =>
                          !onlyMine || session.assignments[l.id] === user.id,
                      )
                      .map((l) => {
                        const c = scene.characters.find(
                            (c) => c.id === l.characterId,
                          ),
                          state = session.states.find(
                            (s) => s.line_id === l.id,
                          );
                        return (
                          <button
                            key={l.id}
                            className={`line-list-item ${activeId === l.id ? "active" : ""}`}
                            disabled={recording}
                            onClick={() => {
                              setActiveId(l.id);
                              if (videoRef.current) {
                                videoRef.current.pause();
                                videoRef.current.currentTime =
                                  scene.offset + l.start;
                              }
                            }}
                          >
                            <span
                              className={`line-state ${state?.status || ""}`}
                            >
                              {state?.status === "approved" ? (
                                <Check size={14} />
                              ) : state?.status === "retake" ? (
                                <RotateCcw size={13} />
                              ) : (
                                scene.lines.indexOf(l) + 1
                              )}
                            </span>
                            <span>
                              <b style={{ color: c?.color }}>{c?.name}</b>
                              <small>
                                {session.mode === "improv" ||
                                session.mode === "blind"
                                  ? "Репліка прихована"
                                  : l.text}
                              </small>
                            </span>
                            <time>{time(l.start)}</time>
                          </button>
                        );
                      })}
                  </div>
                </div>
              </div>
              <div className="panel export-panel">
                <div>
                  <h3>Збираємо вашу історію</h3>
                  <p>
                    {complete
                      ? "Усі фінальні дублі готові. Час почути результат."
                      : `Залишилося підтвердити ${scene.lines.length - approved} реплік.`}
                  </p>
                </div>
                {exporting ? (
                  <div className="export-progress">
                    <Progress value={exportProgress * 100} />
                    <span>
                      {status} {Math.round(exportProgress * 100)}%
                    </span>
                    <Button
                      variant="ghost"
                      onClick={() => exportAbort.current?.abort()}
                    >
                      Скасувати
                    </Button>
                  </div>
                ) : (
                  <div className="button-row">
                    <Button
                      variant="secondary"
                      disabled={working || !session.takes.length}
                      onClick={exportWav}
                    >
                      <Download />
                      WAV
                    </Button>
                    <Button
                      disabled={!host || !complete || recording || working}
                      onClick={exportVideo}
                    >
                      <Clapperboard />
                      Створити відео
                    </Button>
                  </div>
                )}
                <details>
                  <summary>Налаштування експорту</summary>
                  <label className="field">
                    Гучність фону: {Math.round(background * 100)}%
                    <Slider
                      value={[background]}
                      onValueChange={([v]) => setBackground(v)}
                      min={0}
                      max={1}
                      step={0.05}
                    />
                  </label>
                  <p className="hint">
                    Експорт триває приблизно {scene.duration} с. Залиш цю
                    вкладку відкритою. Голоси вирівнюються автоматично;
                    оригінальний діалог вимкнено.
                  </p>
                </details>
                {exportBlob && (
                  <Button
                    variant="secondary"
                    onClick={() =>
                      download(
                        exportBlob,
                        `dubroom.${exportBlob.type.includes("mp4") ? "mp4" : "webm"}`,
                      )
                    }
                  >
                    Завантажити локальний результат
                  </Button>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="premiere-heading">
                <span className="pill lime">
                  <Sparkle />
                  ЦЕ ВАША РОБОТА
                </span>
                <h2>
                  Ті самі кадри.
                  <br />
                  <span>Зовсім інша історія.</span>
                </h2>
                <p>Ви щойно дали цій сцені новий голос.</p>
              </div>
              <video
                className="premiere-video"
                ref={premiereRef}
                src={`/api/media/${session.render_id}`}
                controls
                playsInline
                poster={scene.image || undefined}
              />
              <div className="reaction-row">
                {["😂", "🔥", "👏", "❤️", "💀"].map((emoji) => (
                  <button
                    key={emoji}
                    aria-label={`Реакція ${emoji}`}
                    onClick={() =>
                      run(async () => {
                        await api(`sessions/${id}/chat`, { text: emoji });
                      })
                    }
                  >
                    {emoji}
                  </button>
                ))}
                {host && (
                  <Button
                    variant="secondary"
                    onClick={() => control("play")}
                    disabled={working}
                  >
                    <Play />
                    Дивитися разом
                  </Button>
                )}
              </div>
              <div className="score-grid">
                <div>
                  <strong>
                    {approved}/{scene.lines.length}
                  </strong>
                  <span>Реплік завершено</span>
                </div>
                <div>
                  <strong>
                    {timingScore}
                    <small>%</small>
                  </strong>
                  <span>Відповідність тривалості</span>
                </div>
                <div>
                  <strong>{session.takes.length}</strong>
                  <span>Записаних дублів</span>
                </div>
              </div>
              <p className="hint">
                Оцінка таймінгу порівнює тривалість записів із репліками. Вона
                не оцінює акторську гру чи точність слів.
              </p>
              <div className="premiere-actions">
                <Button
                  onClick={() =>
                    run(async () => {
                      const r = await fetch(`/api/media/${session.render_id}`);
                      if (!r.ok)
                        throw new Error("Не вдалося завантажити файл.");
                      const blob = await r.blob();
                      download(
                        blob,
                        `dubroom.${blob.type.includes("mp4") ? "mp4" : "webm"}`,
                      );
                    })
                  }
                  disabled={working}
                >
                  <Download />
                  Завантажити відео
                </Button>
                {host && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setPublishTitle(scene.title);
                      setPublishOpen(true);
                    }}
                  >
                    Зберегти й поділитися
                  </Button>
                )}
                <Button variant="ghost" onClick={() => onRematch(scene)}>
                  <Shuffle />
                  Озвучити ще раз
                </Button>
                {host && (
                  <Button variant="ghost" onClick={() => control("lobby")}>
                    Змінити дублі
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
        <aside className="room-side">
          <div className="panel participants">
            <div className="panel-title">
              <h3>
                У кімнаті{" "}
                <span className="count">{session.members.length}/8</span>
              </h3>
              {host && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={
                    session.locked ? "Відкрити кімнату" : "Закрити кімнату"
                  }
                  onClick={() => control("lock", { locked: !session.locked })}
                >
                  {session.locked ? <Lock /> : <Unlock />}
                </Button>
              )}
            </div>
            {session.members.map((m) => {
              const w = workload(
                scene.lines.filter(
                  (l) => session.assignments[l.id] === m.user_id,
                ),
              );
              return (
                <div className="participant" key={m.user_id}>
                  <span className="avatar">
                    {m.name.slice(0, 1).toUpperCase()}
                  </span>
                  <div>
                    <b>
                      {m.name}
                      {m.user_id === user.id ? " (ти)" : ""}
                      {m.user_id === session.host_id && <Crown size={13} />}
                    </b>
                    <small>
                      {w.lines} реплік · {Math.round(w.seconds)} с
                      {m.last_seen < session.server_now - 45000
                        ? " · офлайн"
                        : ""}
                    </small>
                  </div>
                  {m.ready ? (
                    <CheckCircle2 size={16} className="success" />
                  ) : (
                    <span className="ready-dot" />
                  )}
                  {host && m.user_id !== user.id && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Вилучити ${m.name}`}
                      onClick={() => control("kick", { userId: m.user_id })}
                    >
                      <Trash2 />
                    </Button>
                  )}
                </div>
              );
            })}
            <label className="check-label publish-consent">
              <Checkbox
                checked={!!me?.publish_ok}
                disabled={working}
                onCheckedChange={(v) =>
                  run(async () => {
                    await api(`sessions/${id}/ready`, {
                      publish_ok: v === true,
                    });
                  })
                }
              />
              <span>Дозволяю публікацію мого голосу в цьому озвученні</span>
            </label>
          </div>
          <div className="panel chat-panel">
            <div className="panel-title">
              <h3>Розмова за лаштунками</h3>
              <Users size={17} />
            </div>
            <div className="chat-messages">
              {!session.messages.length && (
                <p className="chat-empty">
                  Тут поки тихо.
                  <br />
                  Скажи команді «привіт» 👋
                </p>
              )}
              {session.messages.map((m) => (
                <div className="chat-message" key={m.id}>
                  <b>{m.name}</b>
                  <time>
                    {new Date(m.created_at).toLocaleTimeString("uk-UA", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </time>
                  <p>{m.text}</p>
                </div>
              ))}
              <div ref={chatEnd} />
            </div>
            <form
              className="chat-form"
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <Input
                aria-label="Повідомлення у чат"
                placeholder="Напиши щось…"
                value={message}
                maxLength={1000}
                onChange={(e) => setMessage(e.target.value)}
              />
              <Button
                size="icon"
                type="submit"
                disabled={!message.trim() || working}
                aria-label="Надіслати повідомлення"
              >
                <Send />
              </Button>
            </form>
          </div>
          <p className="room-footnote">
            <ShieldCheck size={15} />
            Приватна кімната. Записи доступні лише учасникам до публікації.
          </p>
        </aside>
      </div>
      <Dialog open={publishOpen} onOpenChange={setPublishOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Твоя робота готова до світу</DialogTitle>
            <DialogDescription>
              Збережи озвучення в профілі та обери, хто зможе його побачити.
            </DialogDescription>
          </DialogHeader>
          <label className="field">
            Назва
            <Input
              value={publishTitle}
              onChange={(e) => setPublishTitle(e.target.value)}
              maxLength={100}
            />
          </label>
          <label className="field">
            Видимість
            <SelectField
              label="Видимість озвучення"
              value={visibility}
              onChange={setVisibility}
              options={[
                { value: "private", label: "Тільки я" },
                { value: "unlisted", label: "За посиланням" },
                { value: "public", label: "У спільноті" },
              ]}
            />
          </label>
          <Button
            disabled={working}
            onClick={() =>
              run(async () => {
                const result = await api(`sessions/${id}/publish`, {
                  visibility,
                  title: publishTitle,
                });
                setPublishOpen(false);
                onPublished(result.id);
              })
            }
          >
            Зберегти озвучення
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
function Sparkle() {
  return <Star size={14} />;
}
