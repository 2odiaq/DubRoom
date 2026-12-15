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
    [status, setStatus] = useState<[string, string]>(["Усі зміни збережено", "All changes saved"]),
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
        if (e instanceof Error && e.message.startsWith("Кімната недоступна.")) {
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
        ? ["Є незбережені дублі", "Some takes are pending"]
        : ["Усі дублі збережено", "All takes saved"],
    );
    if (failure) throw failure;
  }
  async function saveTakes(takes: PendingTake[]) {
    setPending((list) => [...list, ...takes]);
    for (const take of takes) {
      await pendingSave(take).catch(() =>
        setError([
          "Локальна резервна копія недоступна. Не закривай вкладку до збереження на сервері.",
          "A local backup is unavailable. Keep this tab open until the upload finishes.",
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
    setStatus(["Готуємо відео…", "Preparing video…"]);
    const stop = () => video.pause();
    signal.addEventListener("abort", stop);
    try {
      video.muted = true;
      await seek(video, scene.offset + (target?.start ?? 0), signal);
      const start = localStart ?? Date.now() + 3000;
      setStatus(["Приготуйся", "Get ready"]);
      while (Date.now() < start) {
        setCountdown(Math.ceil((start - Date.now()) / 1000));
        await pause(Math.min(80, start - Date.now()), signal);
      }
      if (Date.now() - start > 1000)
        throw new Error(
          tr(
            "Не встигли підготувати відео. Ведучий може запустити сцену ще раз.",
            "The video wasn't ready in time. The host can restart the scene.",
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
          setStatus(["Триває запис", "Recording"]);
          setCapturing(true);
        },
      );
      video.pause();
      setCapturing(false);
      setSaving(true);
      setStatus(["Зберігаємо запис…", "Saving recording…"]);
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
      if (signal.aborted) setStatus(["Запис скасовано", "Recording cancelled"]);
      else {
        setError((e as Error).message);
        setStatus(["Перевір стан запису", "Check recording status"]);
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
              "Натисни відтворення, щоб браузер дозволив звук прем’єри.",
              "Press play to enable sound for the premiere.",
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
        setStatus(["Готуємо звук…", "Preparing audio…"]);
        const mix = await mixedAudio(session, background, exportAbort.current.signal);
        setStatus(["Збираємо відео…", "Rendering video…"]);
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
      setStatus(["Зберігаємо фінальне відео…", "Saving the final video…"]);
      await api(`sessions/${id}/render`, f);
      setRender(null);
      await refresh();
      setStatus(["Готово до прем’єри", "Ready for the premiere"]);
    } catch (e) {
      if ((e as Error).name === "AbortError") setStatus(["Експорт скасовано", "Export cancelled"]);
      else {
        setError((e as Error).message);
        setStatus(["Експорт не завершено", "Export incomplete"]);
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
          {tr("Мої озвучення", "My dubs")}
        </Button>
        {error ? (
          <div className="empty-state">
            <h3>{tr("Не вдалося відкрити кімнату", "Couldn't open the room")}</h3>
            <p>{Array.isArray(error) ? tr(...error) : localizeError(error)}</p>
            <Button
              onClick={() =>
                run(async () => {
                  if (invite) await api(`sessions/${id}/join`, { invite });
                  await refresh();
                })
              }
            >
              {tr("Повторити", "Try again")}
            </Button>
          </div>
        ) : (
          <Busy text={tr("Відкриваємо твою кімнату…", "Opening your room…")} />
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
          session.members.find((m) => m.user_id === uid)?.name ?? tr("Колишній учасник", "Former member"),
      );
  const approvalLabel = nextLine
    ? tr("Підтвердити й далі", "Approve & continue")
    : tr("Підтвердити фінальний дубль", "Approve final take");
  function count(n: number, uk: [string, string, string], en: [string, string]) {
    const category = new Intl.PluralRules(locale).select(n);
    return `${n} ${tr(uk[category === "one" ? 0 : category === "few" ? 1 : 2], en[n === 1 ? 0 : 1])}`;
  }
  const countLines = (n: number) => count(n, ["репліка", "репліки", "реплік"], ["line", "lines"]);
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
                  "Залишилися незбережені дублі. Вийти з кімнати?",
                  "Some takes haven't uploaded. Leave the room?",
                ),
              )
            )
              onExit();
          }}
          disabled={recording || exporting}
        >
          <ArrowLeft />
          {tr("Мої озвучення", "My dubs")}
        </Button>
        <div className="room-steps">
          <span className={session.phase === "lobby" ? "active" : ""}>{tr("01 Кімната", "01 Room")}</span>
          <ChevronRight size={14} />
          <span className={session.phase === "studio" ? "active" : ""}>{tr("02 Студія", "02 Studio")}</span>
          <ChevronRight size={14} />
          <span className={session.phase === "premiere" ? "active" : ""}>
            {tr("03 Прем’єра", "03 Premiere")}
          </span>
        </div>
        <span className={`connection ${connection ? "" : "offline"}`}>
          {connection ? tr("Підключено", "Connected") : tr("Відновлюємо зв’язок…", "Reconnecting…")}
        </span>
      </div>
      <div className="room-heading">
        <div>
          <div className="eyebrow">
            {session.phase === "lobby"
              ? tr("ЗБИРАЄМО АКТОРСЬКИЙ СКЛАД", "ASSEMBLING THE CAST")
              : session.phase === "premiere"
                ? tr("ВАШ МОМЕНТ НАСТАВ", "YOUR PREMIERE")
                : "DUB STUDIO"}
          </div>
          <h1>{scene.title}</h1>
          <p>
            {time(scene.duration)} ·{" "}
            {count(
              scene.characters.length,
              ["персонаж", "персонажі", "персонажів"],
              ["character", "characters"],
            )}{" "}
            · {countLines(scene.lines.length)} · {tr("версія", "version")} {scene.version}
          </p>
        </div>
        {host && (
          <Button variant="secondary" onClick={() => inviteFriends()} disabled={busy || !!session.locked}>
            <Copy />
            {session.locked
              ? tr("Кімната закрита", "Room locked")
              : copyLabel
                ? tr("Скопійовано", "Copied")
                : inviteUrl
                  ? tr("Копіювати запрошення", "Copy invite link")
                  : tr("Запросити друзів", "Invite friends")}
          </Button>
        )}
      </div>
      {host && inviteUrl && !session.locked && (
        <div className="invite-strip">
          <Input
            readOnly
            aria-label={tr("Посилання-запрошення", "Invitation link")}
            value={inviteUrl}
            onFocus={(event) => event.target.select()}
          />
          <Button variant="secondary" disabled={busy} onClick={() => inviteFriends(true)}>
            <RotateCcw /> {tr("Замінити посилання", "Replace link")}
          </Button>
          <p>
            {tr(
              "Нове запрошення замінює попереднє. Друзі мають мати доступ до цього сайту.",
              "This invitation replaces the previous one. Your friends need access to this site.",
            )}
          </p>
        </div>
      )}
      {error && !publishOpen && (
        <div className="inline-error" role="alert">
          <AlertCircle size={18} />
          {Array.isArray(error) ? tr(...error) : localizeError(error)}
          <button aria-label={tr("Закрити помилку", "Dismiss error")} onClick={() => setError("")}>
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
              <b>{tr(`Незбережені дублі · ${pending.length}`, `Pending takes · ${pending.length}`)}</b>
              {session.phase === "studio" ? (
                <Button variant="secondary" disabled={busy} onClick={() => run(() => uploadBatch(pending))}>
                  {tr("Повторити збереження", "Retry saving")}
                </Button>
              ) : (
                <p>
                  {tr(
                    "Щоб повторити збереження, поверніться до студії.",
                    "Return to the studio to retry uploading.",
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
                    {tr("Резервна копія · репліка", "Backup · line")}{" "}
                    {scene.lines.findIndex((l) => l.id === take.lineId) + 1}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={busy}
                    aria-label={tr("Видалити локальну копію", "Delete local backup")}
                    onClick={() => {
                      if (
                        !window.confirm(
                          tr(
                            "Видалити цей незбережений дубль із пристрою?",
                            "Delete this unsaved take from this device?",
                          ),
                        )
                      )
                        return;
                      void run(async () => {
                        await pendingDelete(take.id);
                        setPending((items) => items.filter((t) => t.id !== take.id));
                        setStatus(["Резервну копію видалено", "Backup deleted"]);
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
                  <h2>{tr("Ця історія чекає на ваші голоси", "Lend your voices to this story")}</h2>
                  <p>
                    {tr(
                      "Перевірте мікрофони, оберіть ролі та позначте готовність.",
                      "Check your microphones, choose your roles, and mark yourselves ready.",
                    )}
                  </p>
                </div>
              </div>
              <div className="panel">
                <div className="panel-title">
                  <h3>{tr("Хто кого озвучує?", "Who's voicing whom?")}</h3>
                  <span className="count">
                    {tr("Баланс часу", "Speaking time balance")}{" "}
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
                            {count(w.words, ["слово", "слова", "слів"], ["word", "words"])} ·{" "}
                            {w.seconds.toFixed(1)} {tr("с", "s")}
                          </small>
                        </div>
                        <SelectField
                          label={tr(`Роль ${c.name}`, `Role for ${c.name}`)}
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
                                  ? tr("Розподілено по репліках", "Assigned by line")
                                  : tr("Обрати актора", "Choose an actor"),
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
                      {tr("Випадково й порівну", "Assign balanced roles")}
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => control("shuffle", { phrases: true })}
                      disabled={working}
                    >
                      {tr("Випадкові репліки", "Shuffle lines")}
                    </Button>
                  </div>
                )}
              </div>
              <div className="panel">
                <div className="panel-title">
                  <h3>{tr("Як граємо?", "Recording mode")}</h3>
                </div>
                <div className="mode-grid">
                  {[
                    {
                      id: "studio",
                      name: tr("Студія", "Studio"),
                      text: tr(
                        "Записуйте репліки й обирайте найкращі дублі.",
                        "Record each line and choose your best takes.",
                      ),
                      icon: Mic2,
                    },
                    {
                      id: "improv",
                      name: tr("Імпровізація", "Improv"),
                      text: tr(
                        "Персонажі й таймінги є. Слова вигадуйте самі.",
                        "Follow your character's cues and make up your own lines.",
                      ),
                      icon: Shuffle,
                    },
                    {
                      id: "live",
                      name: tr("Наживо", "Live"),
                      text: tr(
                        "Один прохід без пауз. Репліки записуються разом.",
                        "Record everyone's lines together in one continuous take.",
                      ),
                      icon: Radio,
                    },
                    {
                      id: "blind",
                      name: tr("Наосліп", "Blind read"),
                      text: tr(
                        "Наживо, а текст з’являється в останню мить.",
                        "Record live and see each line just as it's due.",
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
                        ? tr("Я готовий до запису", "I'm ready to record")
                        : tr("Мікрофон перевірено, я готовий", "Microphone checked, I'm ready")}
                    </span>
                  </label>
                  <p className="hint" role="status">
                    {!isAssigned
                      ? tr(
                          "Спершу ведучий має розподілити всі репліки.",
                          "The host needs to assign all lines first.",
                        )
                      : !stream
                        ? tr("Увімкни мікрофон, щоб почати.", "Enable your microphone to start.")
                        : tr(
                            `Готові до запису · ${readyCount}/${session.members.length}`,
                            `Ready to record · ${readyCount}/${session.members.length}`,
                          )}
                  </p>
                </div>
                {host ? (
                  <Button
                    disabled={busy || !stream || !isAssigned || readyCount !== session.members.length}
                    onClick={() => control("start")}
                  >
                    <Play />
                    {tr("Почати озвучення", "Start dubbing")}
                  </Button>
                ) : (
                  <span className="muted">{tr("Чекаємо на ведучого", "Waiting for the host")}</span>
                )}
              </div>
            </>
          ) : session.phase === "studio" ? (
            <>
              <div className="studio-toolbar">
                <span className="pill">
                  <Mic2 size={14} />
                  {session.mode === "blind"
                    ? tr("НАОСЛІП", "BLIND READ")
                    : live
                      ? tr("НАЖИВО", "LIVE")
                      : session.mode === "improv"
                        ? tr("ІМПРОВІЗАЦІЯ", "IMPROV")
                        : tr("СТУДІЯ", "STUDIO")}
                </span>
                <span className="muted studio-completion" aria-live="polite">
                  {tr(
                    `Підтверджено · ${approved} / ${scene.lines.length}`,
                    `${approved} / ${scene.lines.length} ${scene.lines.length === 1 ? "line" : "lines"} approved`,
                  )}
                  <Progress
                    aria-label={tr("Підтверджені репліки", "Approved lines")}
                    value={(100 * approved) / scene.lines.length}
                  />
                </span>
                {host && (
                  <Button variant="ghost" onClick={() => control("lobby")} disabled={busy}>
                    {tr("До ролей", "Back to roles")}
                  </Button>
                )}
              </div>
              {live && !recording && (
                <p className="hint">
                  {tr(
                    "Коли ведучий почне прохід, після відліку мікрофон запише сцену. Збережуться лише призначені тобі репліки.",
                    "When the host starts a run, your microphone will record after the countdown. Only your assigned lines are saved.",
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
                            ? tr(" · твоя репліка", " · your line")
                            : ""}
                        </span>
                        <p>
                          {session.mode === "improv"
                            ? tr("Твоя уява. Твої слова.", "Improvise your line.")
                            : session.mode === "blind" && (!capturing || currentTime < cue.start)
                              ? tr(
                                  "Репліка з’явиться під час запису",
                                  "Your line will appear during recording",
                                )
                              : cue.text}
                        </p>
                      </>
                    ) : recording ? (
                      <p>{tr("Наступна репліка вже скоро…", "Next line coming up…")}</p>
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
                      {tr("с", "s")}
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
                      {tr("Репліка", "Line")} {scene.lines.indexOf(line) + 1} · {time(line.start)} —{" "}
                      {time(line.end)} · {(line.end - line.start).toFixed(1)} {tr("с", "s")}
                    </span>
                  </div>
                  <span className="save-status" role="status">
                    {pending.length && !recording
                      ? tr("Очікуємо на збереження", "Pending upload")
                      : tr(...status)}
                  </span>
                </div>
                {saving ? (
                  <Busy text={tr("Зберігаємо дублі…", "Saving takes…")} />
                ) : recording ? (
                  <>
                    <Progress
                      aria-label={tr("Тривалість запису", "Recording progress")}
                      value={recordProgress * 100}
                    />
                    <Button variant="destructive" onClick={() => abort.current?.abort()}>
                      <Square />
                      {tr("Скасувати запис", "Cancel recording")}
                    </Button>
                  </>
                ) : (
                  <div className="record-actions">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={tr("Попередня репліка", "Previous line")}
                      disabled={busy || index <= 0}
                      onClick={() => selectLine(visibleLines[index - 1])}
                    >
                      <ChevronLeft />
                    </Button>
                    <div className="cue-actions">
                      {!live && (
                        <Button variant="secondary" disabled={busy} onClick={() => rehearse(line)}>
                          {rehearsing ? <Square /> : <Play />}
                          {rehearsing ? tr("Зупинити", "Stop") : tr("Репетиція", "Rehearse")}
                        </Button>
                      )}
                      {live ? (
                        <Button
                          disabled={!host || !stream || busy || !isAssigned}
                          onClick={() => control("play")}
                        >
                          <Radio />
                          {host
                            ? tr("Запустити спільний запис", "Start group recording")
                            : tr("Чекаємо на ведучого", "Waiting for host")}
                        </Button>
                      ) : (
                        <Button
                          className="record-button"
                          disabled={!stream || !myLine || busy || rehearsing}
                          onClick={() => record(line)}
                        >
                          <Mic2 />
                          {!myLine
                            ? tr("Репліка іншого актора", "Another actor's line")
                            : lineTakes.length
                              ? tr("Ще один дубль", "Record another take")
                              : tr("Записати репліку", "Record line")}
                        </Button>
                      )}
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={tr("Наступна репліка", "Next line")}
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
                      "Увімкни мікрофон у блоці перевірки, щоб почати запис.",
                      "Enable your microphone in the microphone check to start recording.",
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
                        {tr("Дубль", "Take")} {i + 1}
                      </span>
                      <audio
                        aria-label={tr(`Прослухати дубль ${i + 1}`, `Listen to take ${i + 1}`)}
                        controls
                        preload="none"
                        src={`/api/media/${take.media_id}`}
                      />
                      <span className="muted">
                        {take.duration.toFixed(1)} {tr("с", "s")}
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
                        aria-label={tr(`Обрати дубль ${i + 1}`, `Select take ${i + 1}`)}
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
                        ? tr("Фінальний дубль підтверджено", "Final take approved")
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
                        ? tr("Потрібен новий дубль", "Retake needed")
                        : tr("Перезаписати пізніше", "Record again later")}
                    </Button>
                  </div>
                )}
              </div>
              <div className="studio-lower">
                <div className="panel line-list-panel">
                  <div className="panel-title">
                    <h3>{tr("Сценарій", "Script")}</h3>
                    <label className="check-label">
                      <Checkbox
                        checked={onlyMine && myLines.length > 0}
                        disabled={busy || !myLines.length}
                        onCheckedChange={(v) => {
                          setOnlyMine(v === true);
                          if (v === true && !myLine) selectLine(myLines[0]);
                        }}
                      />
                      <span>{tr("Тільки мої", "My lines only")}</span>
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
                                    ?.name || tr("Без актора", "Unassigned")}
                                </span>
                              )}
                            </b>
                            <small>
                              {session.mode === "improv" || session.mode === "blind"
                                ? tr("Репліка прихована", "Line hidden")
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
                  <h3>{tr("Збираємо вашу історію", "Final video")}</h3>
                  <p>
                    {complete
                      ? host
                        ? tr(
                            "Усі дублі підтверджено. Прослухай мікс або створи відео.",
                            "All takes approved. Preview the mix or create your video.",
                          )
                        : tr(
                            "Усі дублі підтверджено. Ведучий може створити відео.",
                            "All takes approved. The host can create the video.",
                          )
                      : tr(
                          `Залишилося підтвердити · ${scene.lines.length - approved}`,
                          `Lines left to approve · ${scene.lines.length - approved}`,
                        )}
                  </p>
                </div>
                {mixing ? (
                  <div className="button-row" role="status">
                    <LoaderCircle className="spin" size={16} />
                    {tr("Готуємо звук…", "Preparing audio…")}
                    <Button variant="ghost" onClick={() => exportAbort.current?.abort()}>
                      {tr("Скасувати", "Cancel")}
                    </Button>
                  </div>
                ) : exporting ? (
                  <div className="export-progress">
                    <Progress
                      aria-label={tr("Створення відео", "Rendering video")}
                      value={exportProgress * 100}
                    />
                    <span role="status">
                      {tr(...status)} {Math.round(exportProgress * 100)}%
                    </span>
                    {!uploadingVideo && (
                      <Button variant="ghost" onClick={() => exportAbort.current?.abort()}>
                        {tr("Скасувати", "Cancel")}
                      </Button>
                    )}
                    <p>
                      {tr(
                        "Залишай вкладку відкритою й активною до завершення.",
                        "Keep this tab visible until the export finishes.",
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
                      {tr("Прослухати мікс", "Preview mix")}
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
                          ? tr("Повторити завантаження", "Retry upload")
                          : tr("Створити відео", "Create video")}
                      </Button>
                    )}
                  </div>
                )}
                {preview?.key === mixKey && (
                  <div className="mix-preview">
                    <audio
                      controls
                      src={preview.url}
                      aria-label={tr("Мікс вибраних дублів", "Selected takes mix")}
                    />
                    <p>
                      {tr(
                        "У міксі звучать вибрані зірочкою дублі. Незаписані репліки пропущено.",
                        "The mix includes starred takes. Unrecorded lines are silent.",
                      )}
                    </p>
                  </div>
                )}
                <details>
                  <summary>{tr("Налаштування експорту", "Export settings")}</summary>
                  {scene.background && (
                    <label className="field">
                      {tr("Гучність фону:", "Background volume:")} {Math.round(background * 100)}%
                      <Slider
                        aria-label={tr("Гучність фону", "Background volume")}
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
                          "У відео звучатимуть твої дублі та фонова доріжка сцени.",
                          "The video will include your takes and the scene's background track.",
                        )
                      : tr(
                          "У цій сцені немає фонової доріжки. У відео звучатимуть лише записані дублі.",
                          "This scene has no background track. The video will include only the recorded takes.",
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
                    {tr("Завантажити локальний результат", "Download local video")}
                  </Button>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="premiere-heading">
                <span className="pill lime">
                  <Sparkle />
                  {tr("ЦЕ ВАША РОБОТА", "YOUR FINISHED DUB")}
                </span>
                <h2>
                  {tr("Ті самі кадри.", "Same footage.")}
                  <br />
                  <span>{tr("Зовсім інша історія.", "A different story.")}</span>
                </h2>
                <p>{tr("Ви щойно дали цій сцені новий голос.", "You've given this scene a new voice.")}</p>
              </div>
              <video
                className="premiere-video"
                ref={premiereRef}
                src={`/api/media/${session.render_id}`}
                aria-label={scene.title}
                onError={() =>
                  setError([
                    "Відео не відтворюється. Завантаж файл, щоб відкрити його в іншому програвачі.",
                    "Can't play this video here. Download it to watch in another player.",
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
                    aria-label={tr(`Реакція ${emoji}`, `React with ${emoji}`)}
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
                    {tr("Дивитися разом", "Watch together")}
                  </Button>
                )}
              </div>
              <div className="score-grid">
                <div>
                  <strong>
                    {approved}/{scene.lines.length}
                  </strong>
                  <span>{tr("Реплік завершено", "Lines completed")}</span>
                </div>
                <div>
                  <strong>{contributors.size}</strong>
                  <span>
                    {tr(
                      "Голосів у відео",
                      contributors.size === 1 ? "Voice in the video" : "Voices in the video",
                    )}
                  </span>
                </div>
                <div>
                  <strong>{session.takes.length}</strong>
                  <span>{tr("Записаних дублів", "Recorded takes")}</span>
                </div>
              </div>
              <div className="premiere-actions">
                <Button
                  onClick={() =>
                    run(async () => {
                      const r = await fetch(`/api/media/${session.render_id}`);
                      if (!r.ok)
                        throw new Error(tr("Не вдалося завантажити файл.", "Couldn't download the file."));
                      const blob = await r.blob();
                      download(blob, `dubroom.${blob.type.includes("mp4") ? "mp4" : "webm"}`);
                    })
                  }
                  disabled={working}
                >
                  <Download />
                  {tr("Завантажити відео", "Download video")}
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
                    {tr("Зберегти й поділитися", "Save and share")}
                  </Button>
                )}
                <Button variant="ghost" onClick={() => onRematch(scene)}>
                  <Shuffle />
                  {tr("Озвучити ще раз", "Dub again")}
                </Button>
                {host && (
                  <Button variant="ghost" disabled={busy} onClick={() => control("lobby")}>
                    {tr("Змінити дублі", "Change takes")}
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
                {tr("У кімнаті", "In the room")} <span className="count">{session.members.length}/8</span>
              </h3>
              {host && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={
                    session.locked
                      ? tr("Відкрити кімнату", "Unlock room")
                      : tr("Закрити кімнату", "Lock room")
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
                      {m.user_id === user.id ? tr(" (ти)", " (you)") : ""}
                      {m.user_id === session.host_id && <Crown size={13} />}
                    </b>
                    <small>
                      {countLines(w.lines)} · {Math.round(w.seconds)} {tr("с", "s")}
                      {m.last_seen < session.server_now - 45000 ? tr(" · офлайн", " · offline") : ""}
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
                      aria-label={tr(`Вилучити ${m.name}`, `Remove ${m.name}`)}
                      disabled={busy}
                      onClick={() => {
                        if (
                          window.confirm(
                            tr(
                              `Вилучити ${m.name} з кімнати? Поточне запрошення втратить чинність.`,
                              `Remove ${m.name} from the room? The current invitation will expire.`,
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
                  "Дозволяю публікацію мого голосу в цьому озвученні",
                  "I allow my voice to be published in this dub",
                )}
              </span>
            </label>
            <p className="consent-note">
              {tr(
                "Якщо відкличеш згоду, спільні відео з цієї кімнати з твоїм голосом стануть приватними.",
                "Withdrawing consent makes shared dubs from this room that include your voice private.",
              )}
            </p>
          </div>
          <div className="panel chat-panel">
            <div className="panel-title">
              <h3>{tr("Розмова за лаштунками", "Backstage chat")}</h3>
              <Users size={17} />
            </div>
            <div
              className="chat-messages"
              ref={chatRef}
              role="log"
              aria-label={tr("Розмова за лаштунками", "Backstage chat")}
            >
              {!session.messages.length && (
                <p className="chat-empty">
                  {tr("Тут поки тихо.", "No messages yet.")}
                  <br />
                  {tr("Скажи команді «привіт» 👋", "Say hello to the team 👋")}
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
                aria-label={tr("Повідомлення у чат", "Chat message")}
                placeholder={tr("Напиши щось…", "Write a message…")}
                value={message}
                maxLength={1000}
                onChange={(e) => setMessage(e.target.value)}
              />
              <Button
                size="icon"
                type="submit"
                disabled={!message.trim() || working}
                aria-label={tr("Надіслати повідомлення", "Send message")}
              >
                <Send />
              </Button>
            </form>
          </div>
          <p className="room-footnote">
            <ShieldCheck size={15} />
            {tr(
              "Приватна кімната. Записи доступні лише учасникам до публікації.",
              "Private room. Only participants can access recordings before publication.",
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
            <DialogTitle>{tr("Твоя робота готова до світу", "Share your dub")}</DialogTitle>
            <DialogDescription>
              {tr(
                "Збережи озвучення в профілі та обери, хто зможе його побачити.",
                "Save your dub to your profile and choose who can see it.",
              )}
            </DialogDescription>
          </DialogHeader>
          <label className="field">
            {tr("Назва", "Title")}
            <Input
              value={publishTitle}
              onChange={(e) => setPublishTitle(e.target.value)}
              aria-invalid={publishTitle.trim().length < 2}
              maxLength={100}
            />
          </label>
          <label className="field">
            {tr("Видимість", "Visibility")}
            <SelectField
              label={tr("Видимість озвучення", "Dub visibility")}
              value={visibility}
              onChange={setVisibility}
              options={[
                { value: "private", label: tr("Тільки я", "Only me") },
                { value: "unlisted", label: tr("За посиланням", "Anyone with the link") },
                { value: "public", label: tr("У спільноті", "Community") },
              ]}
            />
          </label>
          {publishTitle.trim().length < 2 && (
            <p className="hint">{tr("Введи щонайменше два символи.", "Enter at least two characters.")}</p>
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
                "Дозволяю публікацію мого голосу в цьому озвученні",
                "I allow my voice to be published in this dub",
              )}
            </label>
          )}
          {visibility !== "private" && missingConsent.length > 0 && (
            <p className="inline-error" role="status">
              {tr(
                "Ще потрібна згода на публікацію голосу в кімнаті",
                "Voice consent is still needed in the room",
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
            {tr("Зберегти озвучення", "Save dub")}
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
function Sparkle() {
  return <Star size={14} />;
}
