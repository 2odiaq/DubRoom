"use client";
import { useLocale } from "@/lib/locale";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import "./studio.css";
import {
  ArrowLeft,
  Users,
  Copy,
  Shuffle,
  Check,
  Mic2,
  Play,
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
import { api, ApiError } from "@/lib/api-client";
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
import type { Session, User, Scene, Line } from "@/lib/types";

function audioExtension(blob: Blob) {
  if (blob.type.includes("wav")) return "wav";
  if (blob.type.includes("mp4")) return "m4a";
  if (blob.type.includes("ogg")) return "ogg";
  return "webm";
}

function stopPlayback() {
  document
    .querySelectorAll<HTMLMediaElement>(".room-page audio, .room-page video")
    .forEach((item) => item.pause());
}

function initialLine(session: Session, userId: string) {
  const mine = session.snapshot.lines.filter((l) => session.assignments[l.id] === userId);
  return (
    mine.find((l) => !session.states.some((s) => s.line_id === l.id && s.status === "approved")) ??
    mine[0] ??
    session.snapshot.lines[0]
  );
}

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
  const { t: tr, locale, label, message: localizeError } = useLocale();
  const [session, setSession] = useState<Session | null>(null),
    [error, setError] = useState<string | [string, string]>(""),
    [connection, setConnection] = useState(true),
    [working, setWorking] = useState(false),
    [inviteUrl, setInviteUrl] = useState("");
  const [message, setMessage] = useState(""),
    [stream, setStream] = useState<MediaStream | null>(null);
  const [activeId, setActiveId] = useState(""),
    [onlyMine, setOnlyMine] = useState(false),
    [playingScene, setPlayingScene] = useState(false),
    [testing, setTesting] = useState(false),
    [rehearsing, setRehearsing] = useState(false),
    [recording, setRecording] = useState(false),
    [saving, setSaving] = useState(false),
    [capturing, setCapturing] = useState(false),
    [countdown, setCountdown] = useState<number | null>(null),
    [recordProgress, setRecordProgress] = useState(0),
    [currentTime, setCurrentTime] = useState(0),
    [pending, setPending] = useState<PendingTake[]>([]),
    [status, setStatus] = useState<[string, string]>(["All changes saved", "Усі зміни збережено"]),
    [exporting, setExporting] = useState(false),
    [uploadingVideo, setUploadingVideo] = useState(false),
    [preview, setPreview] = useState<{ url: string; key: string } | null>(null),
    [exportProgress, setExportProgress] = useState(0),
    [render, setRender] = useState<{ blob: Blob; key: string } | null>(null),
    [mixing, setMixing] = useState(false),
    [background, setBackground] = useState(0.4),
    [publishOpen, setPublishOpen] = useState(false),
    [visibility, setVisibility] = useState("private"),
    [publishTitle, setPublishTitle] = useState(""),
    [copyLabel, setCopyLabel] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null),
    premiereRef = useRef<HTMLVideoElement>(null),
    abort = useRef<AbortController | null>(null),
    exportAbort = useRef<AbortController | null>(null),
    rehearsalAbort = useRef<AbortController | null>(null),
    sceneRef = useRef<HTMLDivElement>(null),
    finalRef = useRef<HTMLDivElement>(null),
    serverClockOffset = useRef(0),
    lastLive = useRef(0),
    chatRef = useRef<HTMLDivElement>(null),
    mounted = useRef(true),
    fetchSeq = useRef(0);
  const mixKey = `${session?.take_revision}:${background}`;
  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview.url);
  }, [preview]);

  const refresh = useCallback(async () => {
    const seq = ++fetchSeq.current;
    try {
      const sentAt = Date.now();
      const data = await api<Session>(`sessions/${id}`);
      if (mounted.current && seq === fetchSeq.current) {
        serverClockOffset.current = data.server_now - (sentAt + Date.now()) / 2;
        if (data.host_id !== user.id) setInviteUrl("");
        if (data.phase !== "premiere" || data.host_id !== user.id) setPublishOpen(false);
        if (data.phase === "lobby") {
          setActiveId("");
          setOnlyMine(false);
        }
        setSession(data);
        setConnection(true);
      }
      return data;
    } catch (e) {
      if (mounted.current && seq === fetchSeq.current) {
        setConnection(false);
        if (e instanceof ApiError && e.status === 403) {
          setSession(null);
          setError(e.message);
          abort.current?.abort();
          exportAbort.current?.abort();
          rehearsalAbort.current?.abort();
        }
      }
      throw e;
    }
  }, [id, user.id]);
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
        if (invite) {
          await api(`sessions/${id}/join`, { invite });
          // Once admitted, the member only needs the room ID to reconnect.
          const current = new URL(window.location.href);
          if (!stop && current.searchParams.get("room") === id && current.searchParams.has("invite")) {
            current.searchParams.delete("invite");
            window.history.replaceState({}, "", current.pathname + current.search);
          }
        }
        await refresh();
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
      rehearsalAbort.current?.abort();
      exportAbort.current?.abort();
    };
  }, [id, invite, refresh, user.id]);
  const roomId = session?.id;
  const lastMessageId = session?.messages.at(-1)?.id;
  useEffect(() => {
    if (!roomId) return;
    let active = true;
    pendingList(roomId, user.id)
      .then((local) => {
        if (active)
          setPending((current) => [
            ...local,
            ...current.filter((take) => !local.some((t) => t.id === take.id)),
          ]);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [roomId, user.id]);
  useEffect(() => {
    const chat = chatRef.current;
    if (chat) chat.scrollTop = chat.scrollHeight;
  }, [lastMessageId]);
  const firstLine = session && initialLine(session, user.id);
  const selectedLine = session?.snapshot.lines.find((l) => l.id === activeId) ?? firstLine;
  const selectedStart = selectedLine?.start;
  const offset = session?.snapshot.offset;
  useEffect(() => {
    if (error && !publishOpen) {
      document.querySelector(".room-page > .inline-error")?.scrollIntoView({ block: "nearest" });
    }
  }, [error, publishOpen]);
  useEffect(() => {
    if (session?.phase !== "studio") {
      abort.current?.abort();
      rehearsalAbort.current?.abort();
      return;
    }
    const video = videoRef.current;
    if (!video || selectedStart === undefined || offset === undefined) return;
    const showFrame = () => {
      if (abort.current && !abort.current.signal.aborted) return;
      video.pause();
      video.currentTime = offset + selectedStart;
    };
    const onLoaded = () => queueMicrotask(showFrame);
    if (video.readyState >= 1) showFrame();
    else video.addEventListener("loadedmetadata", onLoaded, { once: true });
    return () => video.removeEventListener("loadedmetadata", onLoaded);
  }, [session?.phase, selectedStart, offset]);
  useEffect(() => {
    const unload = (e: BeforeUnloadEvent) => {
      if (recording || exporting || pending.length) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", unload);
    return () => window.removeEventListener("beforeunload", unload);
  }, [recording, exporting, pending.length]);
  const handleStream = useCallback((s: MediaStream | null) => setStream(s), []);
  const stopMic = useEffectEvent(() => {
    const member = session?.members.find((m) => m.user_id === user.id);
    if (session?.phase === "lobby" && member?.ready && !stream) {
      void api(`sessions/${id}/ready`, { ready: false })
        .then(refresh)
        .catch((e) => setError((e as Error).message));
    }
  });
  useEffect(() => {
    if (!stream && session?.phase === "lobby") stopMic();
  }, [stream, session?.phase]);
  async function run(task: () => Promise<void>) {
    setError("");
    setWorking(true);
    try {
      await task();
      if (mounted.current) await refresh();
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
      if (kind === "kick") setInviteUrl("");
      setSession(next);
    });
  }
  async function inviteFriends(renew = false) {
    await run(async () => {
      let link = inviteUrl;
      if (!link || renew) {
        const result = await api<{ invite: string }>(`sessions/${id}/invite`, {});
        const url = new URL(window.location.origin);
        url.searchParams.set("room", id);
        url.searchParams.set("invite", result.invite);
        link = url.toString();
        setInviteUrl(link);
      }
      try {
        await navigator.clipboard.writeText(link);
        setCopyLabel(true);
        setTimeout(() => setCopyLabel(false), 2500);
      } catch {
        setCopyLabel(false);
      }
    });
  }
  async function send() {
    if (!message.trim() || working) return;
    const text = message;
    await run(async () => {
      await api(`sessions/${id}/chat`, { text });
      setMessage((current) => (current === text ? "" : current));
    });
  }
  async function uploadTake(take: PendingTake) {
    const f = new FormData();
    f.append("file", take.blob, `take.${audioExtension(take.blob)}`);
    f.append("lineId", take.lineId);
    f.append("id", take.id);
    f.append("duration", String(take.duration));
    await api(`sessions/${id}/takes`, f);
    await pendingDelete(take.id).catch(() => {});
    if (mounted.current) setPending((list) => list.filter((x) => x.id !== take.id));
  }
  async function uploadBatch(takes: PendingTake[]) {
    let failure: Error | undefined;
    for (const take of takes) {
      try {
        await uploadTake(take);
      } catch (e) {
        // A reassigned line must not prevent recovery of unrelated lines.
        failure = e as Error;
      }
    }
    setStatus(
      failure
        ? ["Some takes are pending", "Є незбережені дублі"]
        : ["All takes saved", "Усі дублі збережено"],
    );
    if (failure) throw failure;
  }
  async function saveTakes(takes: PendingTake[]) {
    setPending((list) => [...list, ...takes]);
    for (const take of takes) {
      await pendingSave(take).catch(() =>
        setError([
          "A local backup is unavailable. Keep this tab open until the upload finishes.",
          "Локальна резервна копія недоступна. Не закривай вкладку до збереження на сервері.",
        ]),
      );
    }
    try {
      await uploadBatch(takes);
    } finally {
      if (mounted.current) await refresh();
    }
  }
  function selectLine(target: Line, bringIntoView = false) {
    rehearsalAbort.current?.abort();
    stopPlayback();
    setActiveId(target.id);
    if (videoRef.current && session) videoRef.current.currentTime = session.snapshot.offset + target.start;
    if (bringIntoView) sceneRef.current?.scrollIntoView({ block: "nearest" });
  }
  async function rehearse(target: Line) {
    if (!session || recording || exporting) return;
    if (rehearsing) {
      rehearsalAbort.current?.abort();
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    stopPlayback();
    const controller = new AbortController();
    rehearsalAbort.current = controller;
    setRehearsing(true);
    setError("");
    const start = target.start + session.snapshot.offset;
    const end = target.end + session.snapshot.offset;
    const stop = () => video.pause();
    controller.signal.addEventListener("abort", stop);
    try {
      await seek(video, start, controller.signal);
      controller.signal.throwIfAborted();
      await video.play();
      while (!video.paused && video.currentTime < end) await pause(25, controller.signal);
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally {
      controller.signal.removeEventListener("abort", stop);
      if (rehearsalAbort.current === controller) {
        video.pause();
        if (!controller.signal.aborted) video.currentTime = start;
        rehearsalAbort.current = null;
        setRehearsing(false);
      }
    }
  }
  async function record(target: Line | null, localStart?: number) {
    const video = videoRef.current;
    if (!session || !stream || !video || recording || exporting || testing || abort.current) return;
    const scene = session.snapshot;
    const ownLines = scene.lines.filter((l) => session.assignments[l.id] === user.id);
    if (!ownLines.length || (target && !ownLines.includes(target))) return;
    const wasMuted = video.muted;
    const controller = new AbortController();
    const { signal } = controller;
    abort.current = controller;
    rehearsalAbort.current?.abort();
    stopPlayback();
    sceneRef.current?.scrollIntoView({ block: "nearest" });
    setRecording(true);
    if (target) setActiveId(target.id);
    setRecordProgress(0);
    setError("");
    setStatus(["Preparing video…", "Готуємо відео…"]);
    const stop = () => video.pause();
    signal.addEventListener("abort", stop);
    try {
      video.muted = true;
      await seek(video, scene.offset + (target?.start ?? 0), signal);
      const start = localStart ?? Date.now() + 3000;
      setStatus(["Get ready", "Приготуйся"]);
      while (Date.now() < start) {
        setCountdown(Math.ceil((start - Date.now()) / 1000));
        await pause(Math.min(80, start - Date.now()), signal);
      }
      if (Date.now() - start > 1000)
        throw new Error(
          tr(
            "The video wasn't ready in time. The host can restart the scene.",
            "Не встигли підготувати відео. Ведучий може запустити сцену ще раз.",
          ),
        );
      setCountdown(null);
      const result = await recordAudio(
        stream,
        target ? target.end - target.start : scene.duration,
        signal,
        setRecordProgress,
        async () => {
          await video.play();
          signal.throwIfAborted();
          setStatus(["Recording", "Триває запис"]);
          setCapturing(true);
        },
      );
      video.pause();
      setCapturing(false);
      setSaving(true);
      setStatus(["Saving recording…", "Зберігаємо запис…"]);
      const take = { sessionId: id, userId: user.id };
      if (target) {
        await saveTakes([{ ...take, id: crypto.randomUUID(), lineId: target.id, ...result }]);
      } else {
        // Mono PCM at 32 kHz keeps a full 120 s line below the 10 MiB upload cap.
        const context = new OfflineAudioContext(1, Math.ceil(scene.duration * 32000), 32000);
        const source = context.createBufferSource();
        source.buffer = await context.decodeAudioData(await result.blob.arrayBuffer());
        source.connect(context.destination);
        source.start();
        const buffer = await context.startRendering();
        await saveTakes(
          ownLines.map((l) => ({
            ...take,
            id: crypto.randomUUID(),
            lineId: l.id,
            duration: l.end - l.start,
            blob: wav(buffer, l.start, l.end),
          })),
        );
      }
    } catch (e) {
      if (signal.aborted) setStatus(["Recording cancelled", "Запис скасовано"]);
      else {
        setError((e as Error).message);
        setStatus(["Check recording status", "Перевір стан запису"]);
      }
    } finally {
      signal.removeEventListener("abort", stop);
      abort.current = null;
      video.pause();
      video.muted = wasMuted;
      if (mounted.current) {
        setCountdown(null);
        setRecording(false);
        setCapturing(false);
        setSaving(false);
        setRecordProgress(0);
      }
    }
  }
  const startLive = useEffectEvent((localTime: number) => {
    void record(null, localTime);
  });
  const playAt = session?.play_at;
  const phase = session?.phase;
  const previousPhase = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!phase) return;
    if (previousPhase.current && previousPhase.current !== phase) {
      // On phones the lobby's Start button and the export panel sit far below
      // the video. Keep the next step on screen as the layout changes.
      if (phase === "studio" && sceneRef.current)
        sceneRef.current.scrollIntoView({ block: "start" });
      else if (phase === "premiere" && premiereRef.current)
        premiereRef.current.scrollIntoView({ block: "center" });
      else window.scrollTo(0, 0);
    }
    previousPhase.current = phase;
  }, [phase]);
  const mode = session?.mode;
  const duration = session?.snapshot.duration;
  useEffect(() => {
    if (!playAt || !duration) return;
    const localStart = playAt - serverClockOffset.current;
    const delay = localStart - Date.now();
    if (phase === "studio" && (mode === "live" || mode === "blind")) {
      // Only a freshly scheduled start can initiate microphone capture.
      if (lastLive.current === playAt || delay < 0 || !stream) return;
      lastLive.current = playAt;
      startLive(localStart);
      return;
    }
    const video = premiereRef.current;
    if (phase !== "premiere" || !video || delay < -duration * 1000) return;
    const timer = setTimeout(
      () => {
        const elapsed = Math.max(0, (Date.now() - localStart) / 1000);
        if (elapsed >= duration) return;
        video.currentTime = elapsed;
        void video
          .play()
          .catch(() =>
            setError([
              "Press play to enable sound for the premiere.",
              "Натисни відтворення, щоб браузер дозволив звук прем’єри.",
            ]),
          );
      },
      Math.max(0, delay),
    );
    return () => clearTimeout(timer);
  }, [playAt, phase, mode, stream, duration]);
  async function exportVideo() {
    if (!session || exporting || recording || mixing) return;
    stopPlayback();
    setExporting(true);
    setError("");
    setExportProgress(0);
    exportAbort.current = new AbortController();
    try {
      let blob = render?.key === mixKey ? render.blob : null;
      if (!blob) {
        setStatus(["Preparing audio…", "Готуємо звук…"]);
        const mix = await mixedAudio(session, background, exportAbort.current.signal);
        setStatus(["Rendering video…", "Збираємо відео…"]);
        blob = await renderVideo(session, mix, setExportProgress, exportAbort.current.signal,
          videoRef.current?.currentSrc);
        exportAbort.current.signal.throwIfAborted();
        setRender({ blob, key: mixKey });
      }
      setExportProgress(1);
      setUploadingVideo(true);
      const f = new FormData();
      f.append(
        "file",
        new File([blob], blob.type.includes("mp4") ? "dub.mp4" : "dub.webm", {
          type: blob.type,
        }),
      );
      f.append("revision", String(session.take_revision));
      setStatus(["Saving the final video…", "Зберігаємо фінальне відео…"]);
      await api(`sessions/${id}/render`, f);
      setRender(null);
      await refresh();
      setStatus(["Ready for the premiere", "Готово до прем’єри"]);
    } catch (e) {
      if ((e as Error).name === "AbortError") setStatus(["Export cancelled", "Експорт скасовано"]);
      else {
        setError((e as Error).message);
        setStatus(["Export incomplete", "Експорт не завершено"]);
      }
    } finally {
      setExporting(false);
      setUploadingVideo(false);
    }
  }
  async function prepareAudio(save: boolean) {
    if (!session || exporting || mixing || recording) return;
    stopPlayback();
    const controller = new AbortController();
    exportAbort.current = controller;
    setError("");
    setMixing(true);
    try {
      const file = wav(await mixedAudio(session, background, controller.signal));
      if (save) download(file, "dubroom-audio.wav");
      else setPreview({ url: URL.createObjectURL(file), key: mixKey });
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally {
      setMixing(false);
    }
  }
  if (!session)
    return (
      <div>
        <Button variant="ghost" onClick={onExit}>
          <ArrowLeft />
          {tr("My dubs", "Мої озвучення")}
        </Button>
        {error ? (
          <div className="empty-state">
            <h3>{tr("Couldn't open the room", "Не вдалося відкрити кімнату")}</h3>
            <p>{Array.isArray(error) ? tr(...error) : localizeError(error)}</p>
            <Button
              onClick={() =>
                run(async () => {
                  if (invite) await api(`sessions/${id}/join`, { invite });
                  await refresh();
                })
              }
            >
              {tr("Try again", "Повторити")}
            </Button>
          </div>
        ) : (
          <Busy text={tr("Opening your room…", "Відкриваємо твою кімнату…")} />
        )}
      </div>
    );
  const scene = session.snapshot,
    host = session.host_id === user.id,
    me = session.members.find((m) => m.user_id === user.id),
    approved = session.states.filter((s) => s.status === "approved").length,
    line = selectedLine ?? scene.lines[0],
    character = scene.characters.find((c) => c.id === line.characterId)!,
    lineTakes = session.takes.filter((t) => t.line_id === line.id),
    lineState = session.states.find((s) => s.line_id === line.id),
    myLine = session.assignments[line.id] === user.id,
    myLines = scene.lines.filter((l) => session.assignments[l.id] === user.id),
    visibleLines = onlyMine && myLines.length ? myLines : scene.lines,
    index = visibleLines.indexOf(line),
    complete = approved === scene.lines.length,
    live = ["live", "blind"].includes(session.mode),
    canEdit = host || myLine,
    busy = working || recording || exporting || mixing || testing,
    exportBlob = render?.key === mixKey ? render.blob : null,
    isAssigned = scene.lines.every((l) => session.assignments[l.id]),
    readyCount = session.members.filter((m) => m.ready).length,
    cue =
      (live && capturing) || (playingScene && !recording && !rehearsing)
        ? (scene.lines.find(
            (l) => session.assignments[l.id] === user.id && currentTime >= l.start && currentTime < l.end,
          ) ?? scene.lines.find((l) => currentTime >= l.start && currentTime < l.end))
        : line,
    cueCharacter = scene.characters.find((c) => c.id === cue?.characterId),
    remaining = [...visibleLines.slice(index + 1), ...visibleLines.slice(0, index)].filter(
      (l) => !session.states.some((s) => s.line_id === l.id && s.status === "approved"),
    ),
    nextLine =
      remaining.find((l) => session.assignments[l.id] === user.id) ??
      (host
        ? remaining.find((l) => session.states.some((s) => s.line_id === l.id && s.take_id))
        : undefined),
    chosen = new Set(session.states.map((s) => s.take_id)),
    contributors = new Set(session.takes.filter((t) => chosen.has(t.id)).map((t) => t.user_id)),
    missingConsent = Array.from(contributors)
      .filter((uid) => !session.members.some((m) => m.user_id === uid && m.publish_ok))
      .map(
        (uid) =>
          session.members.find((m) => m.user_id === uid)?.name ?? tr("Former member", "Колишній учасник"),
      );
  const approvalLabel = nextLine
    ? tr("Approve & continue", "Підтвердити й далі")
    : tr("Approve final take", "Підтвердити фінальний дубль");
  function count(n: number, en: [string, string], uk: [string, string, string]) {
    const category = new Intl.PluralRules(locale).select(n);
    return `${n} ${tr(en[n === 1 ? 0 : 1], uk[category === "one" ? 0 : category === "few" ? 1 : 2])}`;
  }
  const countLines = (n: number) => count(n, ["line", "lines"], ["репліка", "репліки", "реплік"]);
  return (
    <div
      className="room-page"
      onPlayCapture={(event) => {
        const playing = event.target as HTMLMediaElement;
        if (playing === videoRef.current) setPlayingScene(true);
        if (recording && playing !== videoRef.current) {
          playing.pause();
          return;
        }
        event.currentTarget.querySelectorAll<HTMLMediaElement>("audio, video").forEach((item) => {
          if (item !== playing) item.pause();
        });
      }}
      onPauseCapture={(event) => {
        if (event.target === videoRef.current) setPlayingScene(false);
      }}
    >
      <div className="view-heading">
        <Button
          variant="ghost"
          onClick={() => {
            if (
              !pending.length ||
              window.confirm(
                tr(
                  "Some takes haven't uploaded. Leave the room?",
                  "Залишилися незбережені дублі. Вийти з кімнати?",
                ),
              )
            )
              onExit();
          }}
          disabled={recording || exporting}
        >
          <ArrowLeft />
          {tr("My dubs", "Мої озвучення")}
        </Button>
        <div className="room-steps">
          <span className={session.phase === "lobby" ? "active" : ""}>{tr("01 Room", "01 Кімната")}</span>
          <ChevronRight size={14} />
          <span className={session.phase === "studio" ? "active" : ""}>{tr("02 Studio", "02 Студія")}</span>
          <ChevronRight size={14} />
          <span className={session.phase === "premiere" ? "active" : ""}>
            {tr("03 Premiere", "03 Прем’єра")}
          </span>
        </div>
        <span className={`connection ${connection ? "" : "offline"}`}>
          {connection ? tr("Connected", "Підключено") : tr("Reconnecting…", "Відновлюємо зв’язок…")}
        </span>
      </div>
      <div className="room-heading">
        <div>
          <div className="eyebrow">
            {session.phase === "lobby"
              ? tr("ASSEMBLING THE CAST", "ЗБИРАЄМО АКТОРСЬКИЙ СКЛАД")
              : session.phase === "premiere"
                ? tr("YOUR PREMIERE", "ВАШ МОМЕНТ НАСТАВ")
                : "DUB STUDIO"}
          </div>
          <h1>{scene.title}</h1>
          <p>
            {time(scene.duration)} ·{" "}
            {count(
              scene.characters.length,
              ["character", "characters"],
              ["персонаж", "персонажі", "персонажів"],
            )}{" "}
            · {countLines(scene.lines.length)} · {tr("version", "версія")} {scene.version}
          </p>
        </div>
        {host && (
          <Button variant="secondary" onClick={() => inviteFriends()} disabled={busy || !!session.locked}>
            <Copy />
            {session.locked
              ? tr("Room locked", "Кімната закрита")
              : copyLabel
                ? tr("Copied", "Скопійовано")
                : inviteUrl
                  ? tr("Copy invite link", "Копіювати запрошення")
                  : tr("Invite friends", "Запросити друзів")}
          </Button>
        )}
      </div>
      {host && inviteUrl && !session.locked && (
        <div className="invite-strip">
          <Input
            readOnly
            aria-label={tr("Invitation link", "Посилання-запрошення")}
            value={inviteUrl}
            onFocus={(event) => event.target.select()}
          />
          <Button variant="secondary" disabled={busy} onClick={() => inviteFriends(true)}>
            <RotateCcw /> {tr("Replace link", "Замінити посилання")}
          </Button>
          <p>
            {tr(
              "This invitation replaces the previous one. Your friends need access to this site.",
              "Нове запрошення замінює попереднє. Друзі мають мати доступ до цього сайту.",
            )}
          </p>
        </div>
      )}
      {error && !publishOpen && (
        <div className="inline-error" role="alert">
          <AlertCircle size={18} />
          {Array.isArray(error) ? tr(...error) : localizeError(error)}
          <button aria-label={tr("Dismiss error", "Закрити помилку")} onClick={() => setError("")}>
            ×
          </button>
        </div>
      )}
      <div className="room-layout">
        <div className="room-center">
          {session.phase !== "premiere" && (
            <MicCheck
              onStream={handleStream}
              onTesting={(active) => {
                if (active) stopPlayback();
                setTesting(active);
              }}
              compact={session.phase === "studio"}
              locked={recording || exporting || rehearsing}
            />
          )}
          {pending.length > 0 && !saving && (
            <div className="pending-warning">
              <b>{tr(`Pending takes · ${pending.length}`, `Незбережені дублі · ${pending.length}`)}</b>
              {session.phase === "studio" ? (
                <Button variant="secondary" disabled={busy} onClick={() => run(() => uploadBatch(pending))}>
                  {tr("Retry saving", "Повторити збереження")}
                </Button>
              ) : (
                <p>
                  {tr(
                    "Return to the studio to retry uploading.",
                    "Щоб повторити збереження, поверніться до студії.",
                  )}
                </p>
              )}
              {pending.map((take) => (
                <div className="backup-actions" key={take.id}>
                  <Button
                    variant="ghost"
                    onClick={() =>
                      download(
                        take.blob,
                        `dubroom-backup-${take.lineId}-${take.id.slice(0, 6)}.${audioExtension(take.blob)}`,
                      )
                    }
                  >
                    <Download />
                    {tr("Backup · line", "Резервна копія · репліка")}{" "}
                    {scene.lines.findIndex((l) => l.id === take.lineId) + 1}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={busy}
                    aria-label={tr("Delete local backup", "Видалити локальну копію")}
                    onClick={() => {
                      if (
                        !window.confirm(
                          tr(
                            "Delete this unsaved take from this device?",
                            "Видалити цей незбережений дубль із пристрою?",
                          ),
                        )
                      )
                        return;
                      void run(async () => {
                        await pendingDelete(take.id);
                        setPending((items) => items.filter((t) => t.id !== take.id));
                        setStatus(["Backup deleted", "Резервну копію видалено"]);
                      });
                    }}
                  >
                    <Trash2 />
                  </Button>
                </div>
              ))}
            </div>
          )}
          {session.phase === "lobby" ? (
            <>
              <div className="lobby-scene">
                {/* Private R2 images need the browser's session cookie. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={scene.image || "/favicon.svg"} alt="" />
                <div>
                  <span className="pill">{label(scene.genre)}</span>
                  <h2>{tr("Lend your voices to this story", "Ця історія чекає на ваші голоси")}</h2>
                  <p>
                    {tr(
                      "Check your microphones, choose your roles, and mark yourselves ready.",
                      "Перевірте мікрофони, оберіть ролі та позначте готовність.",
                    )}
                  </p>
                </div>
              </div>
              <div className="panel">
                <div className="panel-title">
                  <h3>{tr("Who's voicing whom?", "Хто кого озвучує?")}</h3>
                  <span className="count">
                    {tr("Speaking time balance", "Баланс часу")}{" "}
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
                    const lines = scene.lines.filter((l) => l.characterId === c.id),
                      w = workload(lines),
                      values = new Set(lines.map((l) => session.assignments[l.id]));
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
                            {countLines(w.lines)} ·{" "}
                            {count(w.words, ["word", "words"], ["слово", "слова", "слів"])} ·{" "}
                            {w.seconds.toFixed(1)} {tr("s", "с")}
                          </small>
                        </div>
                        <SelectField
                          label={tr(`Role for ${c.name}`, `Роль ${c.name}`)}
                          value={
                            values.size === 1 && values.values().next().value
                              ? values.values().next().value!
                              : "unassigned"
                          }
                          disabled={!host || working || !lines.length}
                          options={[
                            {
                              value: "unassigned",
                              label:
                                values.size > 1
                                  ? tr("Assigned by line", "Розподілено по репліках")
                                  : tr("Choose an actor", "Обрати актора"),
                            },
                            ...session.members.map((m) => ({
                              value: m.user_id,
                              label: m.name,
                            })),
                          ]}
                          onChange={(v) => {
                            const assignments = { ...session.assignments };
                            for (const l of lines) {
                              if (v === "unassigned") delete assignments[l.id];
                              else assignments[l.id] = v;
                            }
                            void control("assign", {
                              assignments,
                            });
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
                {host && (
                  <div className="button-row role-actions">
                    <Button variant="secondary" onClick={() => control("shuffle")} disabled={working}>
                      <Shuffle />
                      {tr("Assign balanced roles", "Випадково й порівну")}
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => control("shuffle", { phrases: true })}
                      disabled={working}
                    >
                      {tr("Shuffle lines", "Випадкові репліки")}
                    </Button>
                  </div>
                )}
              </div>
              <div className="panel">
                <div className="panel-title">
                  <h3>{tr("Recording mode", "Як граємо?")}</h3>
                </div>
                <div className="mode-grid">
                  {[
                    {
                      id: "studio",
                      name: tr("Studio", "Студія"),
                      text: tr(
                        "Record each line and choose your best takes.",
                        "Записуйте репліки й обирайте найкращі дублі.",
                      ),
                      icon: Mic2,
                    },
                    {
                      id: "improv",
                      name: tr("Improv", "Імпровізація"),
                      text: tr(
                        "Follow your character's cues and make up your own lines.",
                        "Персонажі й таймінги є. Слова вигадуйте самі.",
                      ),
                      icon: Shuffle,
                    },
                    {
                      id: "live",
                      name: tr("Live", "Наживо"),
                      text: tr(
                        "Record everyone's lines together in one continuous take.",
                        "Один прохід без пауз. Репліки записуються разом.",
                      ),
                      icon: Radio,
                    },
                    {
                      id: "blind",
                      name: tr("Blind read", "Наосліп"),
                      text: tr(
                        "Record live and see each line just as it's due.",
                        "Наживо, а текст з’являється в останню мить.",
                      ),
                      icon: Play,
                    },
                  ].map((m) => (
                    <button
                      key={m.id}
                      className={`mode-card ${session.mode === m.id ? "selected" : ""}`}
                      aria-pressed={session.mode === m.id}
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
                <div>
                  <label className="check-label">
                    <Checkbox
                      checked={!!me?.ready}
                      disabled={busy || !stream}
                      onCheckedChange={(v) =>
                        run(async () => {
                          await api(`sessions/${id}/ready`, {
                            ready: v === true,
                          });
                        })
                      }
                    />
                    <span>
                      {me?.ready && stream
                        ? tr("I'm ready to record", "Я готовий до запису")
                        : tr("Microphone checked, I'm ready", "Мікрофон перевірено, я готовий")}
                    </span>
                  </label>
                  <p className="hint" role="status">
                    {!isAssigned
                      ? tr(
                          "The host needs to assign all lines first.",
                          "Спершу ведучий має розподілити всі репліки.",
                        )
                      : !stream
                        ? tr("Enable your microphone to start.", "Увімкни мікрофон, щоб почати.")
                        : tr(
                            `Ready to record · ${readyCount}/${session.members.length}`,
                            `Готові до запису · ${readyCount}/${session.members.length}`,
                          )}
                  </p>
                </div>
                {host ? (
                  <Button
                    disabled={busy || !stream || !isAssigned || readyCount !== session.members.length}
                    onClick={() => control("start")}
                  >
                    <Play />
                    {tr("Start dubbing", "Почати озвучення")}
                  </Button>
                ) : (
                  <span className="muted">{tr("Waiting for the host", "Чекаємо на ведучого")}</span>
                )}
              </div>
            </>
          ) : session.phase === "studio" ? (
            <>
              <div className="studio-toolbar">
                <span className="pill">
                  <Mic2 size={14} />
                  {session.mode === "blind"
                    ? tr("BLIND READ", "НАОСЛІП")
                    : live
                      ? tr("LIVE", "НАЖИВО")
                      : session.mode === "improv"
                        ? tr("IMPROV", "ІМПРОВІЗАЦІЯ")
                        : tr("STUDIO", "СТУДІЯ")}
                </span>
                <span className="muted studio-completion" aria-live="polite">
                  {tr(
                    `${approved} / ${scene.lines.length} ${scene.lines.length === 1 ? "line" : "lines"} approved`,
                    `Підтверджено · ${approved} / ${scene.lines.length}`,
                  )}
                  <Progress
                    aria-label={tr("Approved lines", "Підтверджені репліки")}
                    value={(100 * approved) / scene.lines.length}
                  />
                </span>
                {host && (
                  <Button variant="ghost" onClick={() => control("lobby")} disabled={busy}>
                    {tr("Back to roles", "До ролей")}
                  </Button>
                )}
              </div>
              {live && !recording && (
                <p className="hint">
                  {tr(
                    "When the host starts a run, your microphone will record after the countdown. Only your assigned lines are saved.",
                    "Коли ведучий почне прохід, після відліку мікрофон запише сцену. Збережуться лише призначені тобі репліки.",
                  )}
                </p>
              )}
              <div ref={sceneRef} className="studio-viewer">
                <SceneVideo
                  scene={scene}
                  interactive
                  videoRef={videoRef}
                  onTime={setCurrentTime}
                  disabled={recording || exporting || rehearsing || testing}
                >
                  <div className="studio-caption">
                    {cue ? (
                      <>
                        <span style={{ color: cueCharacter?.color }}>
                          {cueCharacter?.name}
                          {session.assignments[cue.id] === user.id
                            ? tr(" · your line", " · твоя репліка")
                            : ""}
                        </span>
                        <p>
                          {session.mode === "improv"
                            ? tr("Improvise your line.", "Твоя уява. Твої слова.")
                            : session.mode === "blind" && (!capturing || currentTime < cue.start)
                              ? tr(
                                  "Your line will appear during recording",
                                  "Репліка з’явиться під час запису",
                                )
                              : cue.text}
                        </p>
                      </>
                    ) : recording ? (
                      <p>{tr("Next line coming up…", "Наступна репліка вже скоро…")}</p>
                    ) : null}
                  </div>
                  {countdown !== null && (
                    <strong className="countdown" role="status">
                      {countdown}
                    </strong>
                  )}
                  {capturing && (
                    <div className="recording-badge">
                      <span />
                      REC ·{" "}
                      {((1 - recordProgress) * (live ? scene.duration : line.end - line.start)).toFixed(
                        1,
                      )}{" "}
                      {tr("s", "с")}
                    </div>
                  )}
                </SceneVideo>
              </div>
              <div className="panel record-panel">
                <div className="record-heading">
                  <div>
                    <span className="character-name" style={{ color: character.color }}>
                      {character.name}
                    </span>
                    <span className="muted">
                      {tr("Line", "Репліка")} {scene.lines.indexOf(line) + 1} · {time(line.start)} —{" "}
                      {time(line.end)} · {(line.end - line.start).toFixed(1)} {tr("s", "с")}
                    </span>
                  </div>
                  <span className="save-status" role="status">
                    {pending.length && !recording
                      ? tr("Pending upload", "Очікуємо на збереження")
                      : tr(...status)}
                  </span>
                </div>
                {saving ? (
                  <Busy text={tr("Saving takes…", "Зберігаємо дублі…")} />
                ) : recording ? (
                  <>
                    <Progress
                      aria-label={tr("Recording progress", "Тривалість запису")}
                      value={recordProgress * 100}
                    />
                    <Button variant="destructive" onClick={() => abort.current?.abort()}>
                      <Square />
                      {tr("Cancel recording", "Скасувати запис")}
                    </Button>
                  </>
                ) : (
                  <div className="record-actions">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={tr("Previous line", "Попередня репліка")}
                      disabled={busy || index <= 0}
                      onClick={() => selectLine(visibleLines[index - 1])}
                    >
                      <ChevronLeft />
                    </Button>
                    <div className="cue-actions">
                      {!live && (
                        <Button variant="secondary" disabled={busy} onClick={() => rehearse(line)}>
                          {rehearsing ? <Square /> : <Play />}
                          {rehearsing ? tr("Stop", "Зупинити") : tr("Rehearse", "Репетиція")}
                        </Button>
                      )}
                      {live ? (
                        <Button
                          disabled={!host || !stream || busy || !isAssigned}
                          onClick={() => control("play")}
                        >
                          <Radio />
                          {host
                            ? tr("Start group recording", "Запустити спільний запис")
                            : tr("Waiting for host", "Чекаємо на ведучого")}
                        </Button>
                      ) : (
                        <Button
                          className="record-button"
                          disabled={!stream || !myLine || busy || rehearsing}
                          onClick={() => record(line)}
                        >
                          <Mic2 />
                          {!myLine
                            ? tr("Another actor's line", "Репліка іншого актора")
                            : lineTakes.length
                              ? tr("Record another take", "Ще один дубль")
                              : tr("Record line", "Записати репліку")}
                        </Button>
                      )}
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={tr("Next line", "Наступна репліка")}
                      disabled={busy || index < 0 || index === visibleLines.length - 1}
                      onClick={() => selectLine(visibleLines[index + 1])}
                    >
                      <ChevronRight />
                    </Button>
                  </div>
                )}
                {!stream && (
                  <p className="hint">
                    {tr(
                      "Enable your microphone in the microphone check to start recording.",
                      "Увімкни мікрофон у блоці перевірки, щоб почати запис.",
                    )}
                  </p>
                )}
                <div className="takes-list">
                  {lineTakes.map((take, i) => (
                    <div
                      key={take.id}
                      className={`take-row ${lineState?.take_id === take.id ? "selected" : ""}`}
                    >
                      <span>
                        {tr("Take", "Дубль")} {i + 1}
                      </span>
                      <audio
                        aria-label={tr(`Listen to take ${i + 1}`, `Прослухати дубль ${i + 1}`)}
                        controls
                        preload="none"
                        src={`/api/media/${take.media_id}`}
                      />
                      <span className="muted">
                        {take.duration.toFixed(1)} {tr("s", "с")}
                      </span>
                      <Button
                        size="icon"
                        variant="ghost"
                        disabled={
                          busy ||
                          !canEdit ||
                          (lineState?.take_id === take.id && lineState.status !== "retake")
                        }
                        aria-pressed={lineState?.take_id === take.id}
                        aria-label={tr(`Select take ${i + 1}`, `Обрати дубль ${i + 1}`)}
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
                        <Star fill={lineState?.take_id === take.id ? "currentColor" : "none"} />
                      </Button>
                    </div>
                  ))}
                </div>
                {lineState?.take_id && (
                  <div className="button-row">
                    <Button
                      variant={lineState.status === "approved" ? "secondary" : "default"}
                      disabled={busy || !canEdit || lineState.status === "approved"}
                      onClick={() =>
                        run(async () => {
                          await api(`sessions/${id}/line`, {
                            lineId: line.id,
                            takeId: lineState.take_id,
                            status: "approved",
                          });
                          if (nextLine) selectLine(nextLine, true);
                          else if (approved + 1 === scene.lines.length) {
                            finalRef.current?.scrollIntoView({ block: "nearest" });
                          }
                        })
                      }
                    >
                      <Check />
                      {lineState.status === "approved"
                        ? tr("Final take approved", "Фінальний дубль підтверджено")
                        : approvalLabel}
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={busy || !canEdit || lineState.status === "retake"}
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
                      {lineState.status === "retake"
                        ? tr("Retake needed", "Потрібен новий дубль")
                        : tr("Record again later", "Перезаписати пізніше")}
                    </Button>
                  </div>
                )}
              </div>
              <div className="studio-lower">
                <div className="panel line-list-panel">
                  <div className="panel-title">
                    <h3>{tr("Script", "Сценарій")}</h3>
                    <label className="check-label">
                      <Checkbox
                        checked={onlyMine && myLines.length > 0}
                        disabled={busy || !myLines.length}
                        onCheckedChange={(v) => {
                          setOnlyMine(v === true);
                          if (v === true && !myLine) selectLine(myLines[0]);
                        }}
                      />
                      <span>{tr("My lines only", "Тільки мої")}</span>
                    </label>
                  </div>
                  <div className="line-list">
                    {visibleLines.map((l) => {
                      const c = scene.characters.find((c) => c.id === l.characterId),
                        state = session.states.find((s) => s.line_id === l.id);
                      return (
                        <button
                          key={l.id}
                          className={`line-list-item ${line.id === l.id ? "active" : ""}`}
                          aria-current={line.id === l.id}
                          disabled={busy}
                          onClick={() => selectLine(l, true)}
                        >
                          <span className={`line-state ${state?.status || ""}`}>
                            {state?.status === "approved" ? (
                              <Check size={14} />
                            ) : state?.status === "retake" ? (
                              <RotateCcw size={13} />
                            ) : (
                              scene.lines.indexOf(l) + 1
                            )}
                          </span>
                          <span>
                            <b style={{ color: c?.color }}>
                              {c?.name}
                              {session.members.length > 1 && (
                                <span className="script-actor">
                                  {" · "}
                                  {session.members.find((m) => m.user_id === session.assignments[l.id])
                                    ?.name || tr("Unassigned", "Без актора")}
                                </span>
                              )}
                            </b>
                            <small>
                              {session.mode === "improv" || session.mode === "blind"
                                ? tr("Line hidden", "Репліка прихована")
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
              <div className="panel export-panel" ref={finalRef}>
                <div>
                  <h3>{tr("Final video", "Збираємо вашу історію")}</h3>
                  <p>
                    {complete
                      ? host
                        ? tr(
                            "All takes approved. Preview the mix or create your video.",
                            "Усі дублі підтверджено. Прослухай мікс або створи відео.",
                          )
                        : tr(
                            "All takes approved. The host can create the video.",
                            "Усі дублі підтверджено. Ведучий може створити відео.",
                          )
                      : tr(
                          `Lines left to approve · ${scene.lines.length - approved}`,
                          `Залишилося підтвердити · ${scene.lines.length - approved}`,
                        )}
                  </p>
                </div>
                {mixing ? (
                  <div className="button-row" role="status">
                    <LoaderCircle className="spin" size={16} />
                    {tr("Preparing audio…", "Готуємо звук…")}
                    <Button variant="ghost" onClick={() => exportAbort.current?.abort()}>
                      {tr("Cancel", "Скасувати")}
                    </Button>
                  </div>
                ) : exporting ? (
                  <div className="export-progress">
                    <Progress
                      aria-label={tr("Rendering video", "Створення відео")}
                      value={exportProgress * 100}
                    />
                    <span role="status">
                      {tr(...status)} {Math.round(exportProgress * 100)}%
                    </span>
                    {!uploadingVideo && (
                      <Button variant="ghost" onClick={() => exportAbort.current?.abort()}>
                        {tr("Cancel", "Скасувати")}
                      </Button>
                    )}
                    <p>
                      {tr(
                        "Keep this tab visible until the export finishes.",
                        "Залишай вкладку відкритою й активною до завершення.",
                      )}
                    </p>
                  </div>
                ) : (
                  <div className="button-row">
                    <Button
                      variant="secondary"
                      disabled={busy || !session.takes.length || preview?.key === mixKey}
                      onClick={() => prepareAudio(false)}
                    >
                      <Volume2 />
                      {tr("Preview mix", "Прослухати мікс")}
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={busy || !session.takes.length}
                      onClick={() => prepareAudio(true)}
                    >
                      <Download />
                      WAV
                    </Button>
                    {host && (
                      <Button disabled={!complete || busy} onClick={exportVideo}>
                        <Clapperboard />
                        {exportBlob
                          ? tr("Retry upload", "Повторити завантаження")
                          : tr("Create video", "Створити відео")}
                      </Button>
                    )}
                  </div>
                )}
                {preview?.key === mixKey && (
                  <div className="mix-preview">
                    <audio
                      controls
                      src={preview.url}
                      aria-label={tr("Selected takes mix", "Мікс вибраних дублів")}
                    />
                    <p>
                      {tr(
                        "The mix includes starred takes. Unrecorded lines are silent.",
                        "У міксі звучать вибрані зірочкою дублі. Незаписані репліки пропущено.",
                      )}
                    </p>
                  </div>
                )}
                <details>
                  <summary>{tr("Export settings", "Налаштування експорту")}</summary>
                  {scene.background && (
                    <label className="field">
                      {tr("Background volume:", "Гучність фону:")} {Math.round(background * 100)}%
                      <Slider
                        aria-label={tr("Background volume", "Гучність фону")}
                        disabled={busy}
                        value={[background]}
                        onValueChange={([v]) => setBackground(v)}
                        min={0}
                        max={1}
                        step={0.05}
                      />
                    </label>
                  )}
                  <p className="hint">
                    {scene.background
                      ? tr(
                          "The video will include your takes and the scene's background track.",
                          "У відео звучатимуть твої дублі та фонова доріжка сцени.",
                        )
                      : tr(
                          "This scene has no background track. The video will include only the recorded takes.",
                          "У цій сцені немає фонової доріжки. У відео звучатимуть лише записані дублі.",
                        )}
                  </p>
                </details>
                {exportBlob && !exporting && (
                  <Button
                    variant="secondary"
                    onClick={() =>
                      download(exportBlob, `dubroom.${exportBlob.type.includes("mp4") ? "mp4" : "webm"}`)
                    }
                  >
                    {tr("Download local video", "Завантажити локальний результат")}
                  </Button>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="premiere-heading">
                <span className="pill lime">
                  <Sparkle />
                  {tr("YOUR FINISHED DUB", "ЦЕ ВАША РОБОТА")}
                </span>
                <h2>
                  {tr("Same footage.", "Ті самі кадри.")}
                  <br />
                  <span>{tr("A different story.", "Зовсім інша історія.")}</span>
                </h2>
                <p>{tr("You've given this scene a new voice.", "Ви щойно дали цій сцені новий голос.")}</p>
              </div>
              <video
                className="premiere-video"
                ref={premiereRef}
                src={`/api/media/${session.render_id}`}
                aria-label={scene.title}
                onError={() =>
                  setError([
                    "Can't play this video here. Download it to watch in another player.",
                    "Відео не відтворюється. Завантаж файл, щоб відкрити його в іншому програвачі.",
                  ])
                }
                controls
                playsInline
                poster={scene.image || undefined}
              />
              <div className="reaction-row">
                {["😂", "🔥", "👏", "❤️", "💀"].map((emoji) => (
                  <button
                    key={emoji}
                    aria-label={tr(`React with ${emoji}`, `Реакція ${emoji}`)}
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
                  <Button variant="secondary" onClick={() => control("play")} disabled={working}>
                    <Play />
                    {tr("Watch together", "Дивитися разом")}
                  </Button>
                )}
              </div>
              <div className="score-grid">
                <div>
                  <strong>
                    {approved}/{scene.lines.length}
                  </strong>
                  <span>{tr("Lines completed", "Реплік завершено")}</span>
                </div>
                <div>
                  <strong>{contributors.size}</strong>
                  <span>
                    {tr(
                      contributors.size === 1 ? "Voice in the video" : "Voices in the video",
                      "Голосів у відео",
                    )}
                  </span>
                </div>
                <div>
                  <strong>{session.takes.length}</strong>
                  <span>{tr("Recorded takes", "Записаних дублів")}</span>
                </div>
              </div>
              <div className="premiere-actions">
                <Button
                  onClick={() =>
                    run(async () => {
                      const r = await fetch(`/api/media/${session.render_id}`);
                      if (!r.ok)
                        throw new Error(tr("Couldn't download the file.", "Не вдалося завантажити файл."));
                      const blob = await r.blob();
                      download(blob, `dubroom.${blob.type.includes("mp4") ? "mp4" : "webm"}`);
                    })
                  }
                  disabled={working}
                >
                  <Download />
                  {tr("Download video", "Завантажити відео")}
                </Button>
                {host && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setError("");
                      setPublishTitle(scene.title);
                      setVisibility("private");
                      setPublishOpen(true);
                    }}
                  >
                    {tr("Save and share", "Зберегти й поділитися")}
                  </Button>
                )}
                <Button variant="ghost" onClick={() => onRematch(scene)}>
                  <Shuffle />
                  {tr("Dub again", "Озвучити ще раз")}
                </Button>
                {host && (
                  <Button variant="ghost" disabled={busy} onClick={() => control("lobby")}>
                    {tr("Change takes", "Змінити дублі")}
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
                {tr("In the room", "У кімнаті")} <span className="count">{session.members.length}/8</span>
              </h3>
              {host && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={
                    session.locked
                      ? tr("Unlock room", "Відкрити кімнату")
                      : tr("Lock room", "Закрити кімнату")
                  }
                  disabled={busy}
                  onClick={() => control("lock", { locked: !session.locked })}
                >
                  {session.locked ? <Lock /> : <Unlock />}
                </Button>
              )}
            </div>
            {session.members.map((m) => {
              const w = workload(scene.lines.filter((l) => session.assignments[l.id] === m.user_id));
              return (
                <div className="participant" key={m.user_id}>
                  <span className="avatar">{m.name.slice(0, 1).toUpperCase()}</span>
                  <div>
                    <b>
                      {m.name}
                      {m.user_id === user.id ? tr(" (you)", " (ти)") : ""}
                      {m.user_id === session.host_id && <Crown size={13} />}
                    </b>
                    <small>
                      {countLines(w.lines)} · {Math.round(w.seconds)} {tr("s", "с")}
                      {m.last_seen < session.server_now - 45000 ? tr(" · offline", " · офлайн") : ""}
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
                      aria-label={tr(`Remove ${m.name}`, `Вилучити ${m.name}`)}
                      disabled={busy}
                      onClick={() => {
                        if (
                          window.confirm(
                            tr(
                              `Remove ${m.name} from the room? The current invitation will expire.`,
                              `Вилучити ${m.name} з кімнати? Поточне запрошення втратить чинність.`,
                            ),
                          )
                        )
                          void control("kick", { userId: m.user_id });
                      }}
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
              <span>
                {tr(
                  "I allow my voice to be published in this dub",
                  "Дозволяю публікацію мого голосу в цьому озвученні",
                )}
              </span>
            </label>
            <p className="consent-note">
              {tr(
                "Withdrawing consent makes shared dubs from this room that include your voice private.",
                "Якщо відкличеш згоду, спільні відео з цієї кімнати з твоїм голосом стануть приватними.",
              )}
            </p>
          </div>
          <div className="panel chat-panel">
            <div className="panel-title">
              <h3>{tr("Backstage chat", "Розмова за лаштунками")}</h3>
              <Users size={17} />
            </div>
            <div
              className="chat-messages"
              ref={chatRef}
              role="log"
              aria-label={tr("Backstage chat", "Розмова за лаштунками")}
            >
              {!session.messages.length && (
                <p className="chat-empty">
                  {tr("No messages yet.", "Тут поки тихо.")}
                  <br />
                  {tr("Say hello to the team 👋", "Скажи команді «привіт» 👋")}
                </p>
              )}
              {session.messages.map((m) => (
                <div className="chat-message" key={m.id}>
                  <b>{m.name}</b>
                  <time>
                    {new Date(m.created_at).toLocaleTimeString(locale, {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </time>
                  <p>{m.text}</p>
                </div>
              ))}
            </div>
            <form
              className="chat-form"
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <Input
                aria-label={tr("Chat message", "Повідомлення у чат")}
                placeholder={tr("Write a message…", "Напиши щось…")}
                value={message}
                maxLength={1000}
                onChange={(e) => setMessage(e.target.value)}
              />
              <Button
                size="icon"
                type="submit"
                disabled={!message.trim() || working}
                aria-label={tr("Send message", "Надіслати повідомлення")}
              >
                <Send />
              </Button>
            </form>
          </div>
          <p className="room-footnote">
            <ShieldCheck size={15} />
            {tr(
              "Private room. Only participants can access recordings before publication.",
              "Приватна кімната. Записи доступні лише учасникам до публікації.",
            )}
          </p>
        </aside>
      </div>
      <Dialog
        open={publishOpen}
        onOpenChange={(open) => {
          if (!working) {
            setPublishOpen(open);
            setError("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tr("Share your dub", "Твоя робота готова до світу")}</DialogTitle>
            <DialogDescription>
              {tr(
                "Save your dub to your profile and choose who can see it.",
                "Збережи озвучення в профілі та обери, хто зможе його побачити.",
              )}
            </DialogDescription>
          </DialogHeader>
          <label className="field">
            {tr("Title", "Назва")}
            <Input
              value={publishTitle}
              onChange={(e) => setPublishTitle(e.target.value)}
              aria-invalid={publishTitle.trim().length < 2}
              maxLength={100}
            />
          </label>
          <label className="field">
            {tr("Visibility", "Видимість")}
            <SelectField
              label={tr("Dub visibility", "Видимість озвучення")}
              value={visibility}
              onChange={setVisibility}
              options={[
                { value: "private", label: tr("Only me", "Тільки я") },
                { value: "unlisted", label: tr("Anyone with the link", "За посиланням") },
                { value: "public", label: tr("Community", "У спільноті") },
              ]}
            />
          </label>
          {publishTitle.trim().length < 2 && (
            <p className="hint">{tr("Enter at least two characters.", "Введи щонайменше два символи.")}</p>
          )}
          {visibility !== "private" && contributors.has(user.id) && !me?.publish_ok && (
            <label className="check-label">
              <Checkbox
                checked={false}
                disabled={working}
                onCheckedChange={() =>
                  run(async () => {
                    await api(`sessions/${id}/ready`, { publish_ok: true });
                  })
                }
              />
              {tr(
                "I allow my voice to be published in this dub",
                "Дозволяю публікацію мого голосу в цьому озвученні",
              )}
            </label>
          )}
          {visibility !== "private" && missingConsent.length > 0 && (
            <p className="inline-error" role="status">
              {tr(
                "Voice consent is still needed in the room",
                "Ще потрібна згода на публікацію голосу в кімнаті",
              )}{" "}
              · {missingConsent.join(", ")}
            </p>
          )}
          {error && (
            <p className="inline-error" role="alert">
              {Array.isArray(error) ? tr(...error) : localizeError(error)}
            </p>
          )}
          <Button
            disabled={
              working ||
              publishTitle.trim().length < 2 ||
              (visibility !== "private" && !!missingConsent.length)
            }
            onClick={() =>
              run(async () => {
                const result = await api<{id: string}>(`sessions/${id}/publish`, {
                  visibility,
                  title: publishTitle,
                });
                setPublishOpen(false);
                onPublished(result.id);
              })
            }
          >
            {tr("Save dub", "Зберегти озвучення")}
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
function Sparkle() {
  return <Star size={14} />;
}
