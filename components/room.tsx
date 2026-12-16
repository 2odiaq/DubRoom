"use client";
import { useLocale } from "@/lib/locale";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import "./studio.css";
import { LineTracks } from "./line-tracks";
import { defaultVoice, mixBlocks, type VoiceSettings } from "@/lib/mixer";
import { uploadMedia } from "@/lib/upload";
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
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { MicCheck } from "./mic-check";
import { Busy, SceneVideo, SelectField } from "./shared";
import { api, ApiError } from "@/lib/api-client";
import { fetchRender } from "@/lib/render-download";
import { balance, workload } from "@/lib/domain";
import { time } from "@/lib/scenes";
import {
  download,
  mixWav,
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
  const approved = new Set(session.states.filter((s) => s.status === "approved").map((s) => s.line_id));
  return mine.find((l) => !approved.has(l.id)) ?? mine[0] ?? session.snapshot.lines[0];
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
  onRematch: (s: Scene, solo: boolean) => void;
  onPublished: (id: string) => void;
}) {
  const { t: tr, locale, message: localizeError } = useLocale();
  const [sound, setSound] = useState(() => {
    try {
      const raw = localStorage.getItem("dubroom-mix-" + id);
      if (raw) {
        const { level, echo, background } = JSON.parse(raw);
        if (
          typeof level === "number" &&
          level >= 0 &&
          level <= 2 &&
          typeof echo === "number" &&
          echo >= 0 &&
          echo <= 0.6 &&
          typeof background === "number" &&
          background >= 0 &&
          background <= 1
        )
          return { voice: { level, echo }, background };
      }
    } catch {
      /* Storage is optional. */
    }
    return { voice: defaultVoice, background: 0.4 };
  });
  const { voice, background } = sound;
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
    [preview, setPreview] = useState<{ url: string; key: string } | null>(null),
    [exportProgress, setExportProgress] = useState(0),
    [downloadProgress, setDownloadProgress] = useState<number | null>(null),
    [render, setRender] = useState<{ blob: Blob; key: string } | null>(null),
    [mixing, setMixing] = useState(false),
    [publishOpen, setPublishOpen] = useState(false),
    [visibility, setVisibility] = useState("private"),
    [publishTitle, setPublishTitle] = useState(""),
    [copyLabel, setCopyLabel] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null),
    premiereRef = useRef<HTMLVideoElement>(null),
    abort = useRef<AbortController | null>(null),
    exportAbort = useRef<AbortController | null>(null),
    downloadAbort = useRef<AbortController | null>(null),
    rehearsalAbort = useRef<AbortController | null>(null),
    sceneRef = useRef<HTMLDivElement>(null),
    finalRef = useRef<HTMLDivElement>(null),
    serverClockOffset = useRef(0),
    lastLive = useRef(0),
    chatRef = useRef<HTMLDivElement>(null),
    mounted = useRef(true),
    fetchSeq = useRef(0);
  const [catalogSource, setCatalogSource] = useState("");
  const [monitor, setMonitor] = useState(false);
  const [lineSearch, setLineSearch] = useState("");
  const [showTeam, setShowTeam] = useState(false);
  const mixKey = `${session?.take_revision}:${background}:${voice.level}:${voice.echo}`;
  function updateSound(settings: VoiceSettings, gain: number) {
    setSound({ voice: settings, background: gain });
    try {
      localStorage.setItem("dubroom-mix-" + id, JSON.stringify({ ...settings, background: gain }));
    } catch {}
  }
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
          downloadAbort.current?.abort();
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
      exportAbort.current?.abort();
      downloadAbort.current?.abort();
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
  const selectedLine =
    session?.snapshot.lines.find((l) => l.id === activeId) ?? (session && initialLine(session, user.id));
  const selectedStart = selectedLine?.start;
  useEffect(() => {
    const row = document.querySelector<HTMLElement>('.line-list-item[aria-current="true"]');
    const list = row?.parentElement;
    if (
      row &&
      list &&
      (row.offsetTop < list.scrollTop ||
        row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight)
    )
      list.scrollTop = row.offsetTop - list.clientHeight / 3;
  }, [selectedLine?.id, onlyMine, lineSearch]);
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
    await uploadMedia(
      take.blob,
      "take",
      { lineId: take.lineId, id: take.id, duration: String(take.duration) },
      undefined,
      `sessions/${id}/takes`,
    );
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
    setLineSearch("");
    setActiveId(target.id);
    if (videoRef.current && session) videoRef.current.currentTime = session.snapshot.offset + target.start;
    if (bringIntoView) sceneRef.current?.scrollIntoView({ block: "nearest" });
  }
  async function record(target: Line | null, localStart?: number) {
    const video = videoRef.current;
    if (!session || !stream || !video || recording || exporting || testing || abort.current) return;
    const scene = session.snapshot;
    const ownLines = scene.lines.filter((l) => session.assignments[l.id] === user.id);
    if (!ownLines.length || (target && !ownLines.includes(target))) return;
    const wasMuted = video.muted;
    const guide = monitor && scene.reference ? new Audio(scene.reference) : null;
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
      video.muted = !monitor || !!guide;
      const position = scene.offset + (target?.start ?? 0);
      await Promise.all([seek(video, position, signal), guide && seek(guide, position, signal)]);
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
          await Promise.all([video.play(), guide?.play()]);
          signal.throwIfAborted();
          setStatus(["Recording", "Триває запис"]);
          setCapturing(true);
        },
      );
      video.pause();
      guide?.pause();
      setCapturing(false);
      setSaving(true);
      setStatus(["Saving recording…", "Зберігаємо запис…"]);
      const take = { sessionId: id, userId: user.id };
      if (target) {
        await saveTakes([{ ...take, id: crypto.randomUUID(), lineId: target.id, ...result }]);
      } else {
        // Split a continuous group recording at the performer’s assigned cues.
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
      guide?.pause();
      if (guide) guide.removeAttribute("src");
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
      if (phase === "studio" && sceneRef.current) sceneRef.current.scrollIntoView({ block: "start" });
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
    if (!session || exporting || recording || mixing || rehearsing) return;
    stopPlayback();
    setExporting(true);
    setError("");
    setExportProgress(0);
    exportAbort.current = new AbortController();
    try {
      let blob = render?.key === mixKey ? render.blob : null;
      if (!blob) {
        setStatus(["Preparing audio…", "Готуємо звук…"]);
        const mix = mixBlocks(session, background, exportAbort.current.signal, voice);
        setStatus(["Rendering video…", "Збираємо відео…"]);
        blob = await renderVideo(
          session,
          mix,
          setExportProgress,
          exportAbort.current.signal,
          videoRef.current?.currentSrc,
        );
        exportAbort.current.signal.throwIfAborted();
        setRender({ blob, key: mixKey });
      }
      setExportProgress(0);
      setStatus(["Saving the final video…", "Зберігаємо фінальне відео…"]);
      await uploadMedia(
        blob,
        "render",
        { revision: String(session.take_revision) },
        setExportProgress,
        `sessions/${id}/render`,
        exportAbort.current.signal,
      );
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
    }
  }
  async function prepareAudio(save: boolean) {
    if (!session || exporting || mixing || recording || rehearsing) return;
    stopPlayback();
    const controller = new AbortController();
    exportAbort.current = controller;
    setError("");
    setMixing(true);
    try {
      const file = await mixWav(mixBlocks(session, background, controller.signal, voice));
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
    lineTakes = session.takes.filter((t) => t.line_id === line.id),
    lineState = session.states.find((s) => s.line_id === line.id),
    selectedTake = lineTakes.find((take) => take.id === lineState?.take_id),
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
    stateById = new Map(session.states.map((state) => [state.line_id, state])),
    numberById = new Map(scene.lines.map((l, i) => [l.id, i + 1])),
    remaining = [...visibleLines.slice(index + 1), ...visibleLines.slice(0, index)].filter(
      (l) => stateById.get(l.id)?.status !== "approved",
    ),
    nextLine =
      remaining.find((l) => session.assignments[l.id] === user.id) ??
      (host ? remaining.find((l) => stateById.get(l.id)?.take_id) : undefined),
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
    : tr("Approve", "Підтвердити");
  function count(n: number, en: [string, string], uk: [string, string, string]) {
    const category = new Intl.PluralRules(locale).select(n);
    return `${n} ${tr(en[n === 1 ? 0 : 1], uk[category === "one" ? 0 : category === "few" ? 1 : 2])}`;
  }
  const countLines = (n: number) => count(n, ["line", "lines"], ["репліка", "репліки", "реплік"]);
  return (
    <div
      className="room-page"
      data-phase={session.phase}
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
          disabled={recording || exporting || mixing}
        >
          <ArrowLeft />
          {tr("My dubs", "Мої озвучення")}
        </Button>
        <h1>{scene.title}</h1>
        {session.phase === "studio" && (
          <span className="approved-count">
            {tr("Approved", "Підтверджено")} {approved} / {scene.lines.length}
          </span>
        )}
        {session.phase === "premiere" && (
          <span className="approved-count">{tr("Video ready", "Відео готове")}</span>
        )}
        {!connection && (
          <span className="connection offline">{tr("Reconnecting…", "Відновлюємо зв’язок…")}</span>
        )}
        {session.members.length > 1 && session.phase !== "lobby" && (
          <Button variant="ghost" aria-expanded={showTeam} onClick={() => setShowTeam(!showTeam)}>
            <Users /> {tr("Room", "Кімната")} · {session.members.length}
          </Button>
        )}
        {host && session.phase === "studio" && (session.members.length > 1 || live) && (
          <Button variant="ghost" disabled={busy || rehearsing} onClick={() => control("lobby")}>
            {tr("Roles", "Ролі")}
          </Button>
        )}
        {host && session.phase === "lobby" && (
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
      {host && session.phase === "lobby" && inviteUrl && !session.locked && (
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
              compact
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
              <div className="panel">
                <div className="panel-title">
                  <h3>{tr("Roles", "Ролі")}</h3>
                  {isAssigned && session.members.length > 1 && (
                    <span className="count">
                      {tr("Speaking time balance", "Баланс часу")}{" "}
                      {balance(
                        scene,
                        session.assignments,
                        session.members.map((m) => m.user_id),
                      )}
                      %
                    </span>
                  )}
                </div>
                <div className="role-list">
                  {scene.characters.map((c) => {
                    const lines = scene.lines.filter((l) => l.characterId === c.id),
                      w = workload(lines),
                      values = new Set(lines.map((l) => session.assignments[l.id]));
                    return (
                      <div className="role-row" key={c.id}>
                        <span className="role-avatar" style={{ background: c.color + "22", color: c.color }}>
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
                      {tr("Assign roles automatically", "Розподілити ролі")}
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
              <details className="panel mode-options">
                <summary>
                  {tr("Recording mode", "Режим запису")} ·{" "}
                  {session.mode === "studio"
                    ? tr("Line by line", "По репліках")
                    : session.mode === "improv"
                      ? tr("Improv", "Імпровізація")
                      : session.mode === "live"
                        ? tr("Live", "Наживо")
                        : tr("Blind read", "Наосліп")}
                </summary>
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
              </details>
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
              {live && !recording && (
                <p className="hint live-hint">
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
                  onReady={(ready) => setCatalogSource(ready ? videoRef.current?.currentSrc || "" : "")}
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
                <div className="cue-switch">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={tr("Previous line", "Попередня репліка")}
                    disabled={busy || index <= 0}
                    onClick={() => selectLine(visibleLines[index - 1])}
                  >
                    <ChevronLeft />
                  </Button>
                  <span>
                    {tr("Line", "Репліка")} {scene.lines.indexOf(line) + 1}/{scene.lines.length}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={tr("Next line", "Наступна репліка")}
                    disabled={busy || index < 0 || index === visibleLines.length - 1}
                    onClick={() => selectLine(visibleLines[index + 1])}
                  >
                    <ChevronRight />
                  </Button>
                  <span className="cue-clock">
                    {time(line.start)} – {time(line.end)}
                  </span>
                  <span className="cue-length">
                    {(line.end - line.start).toFixed(1)} {tr("s", "с")}
                  </span>
                  {lineTakes.length > 1 && (
                    <select
                      aria-label={tr("Selected take", "Вибраний дубль")}
                      disabled={busy || rehearsing || !canEdit}
                      value={lineState?.take_id ?? ""}
                      onChange={(e) => {
                        const takeId = e.target.value;
                        void run(async () => {
                          await api(`sessions/${id}/line`, { lineId: line.id, takeId, status: "recorded" });
                        });
                      }}
                    >
                      {lineTakes.map((take, i) => (
                        <option key={take.id} value={take.id}>
                          {tr("Take", "Дубль")} {i + 1}
                        </option>
                      ))}
                    </select>
                  )}
                  {recording && <span role="status">{tr(...status)}</span>}
                </div>
                <LineTracks
                  catalogSource={catalogSource}
                  scene={scene}
                  line={line}
                  media={selectedTake ? `/api/media/${selectedTake.media_id}` : undefined}
                  videoRef={videoRef}
                  controllerRef={rehearsalAbort}
                  disabled={busy}
                  settings={voice}
                  onSettings={(settings) => updateSound(settings, background)}
                  background={background}
                  onBackground={(value) => updateSound(voice, value)}
                  monitor={monitor}
                  onMonitor={setMonitor}
                  onPlaying={setRehearsing}
                  onError={setError}
                  progress={recording ? recordProgress : 0}
                >
                  {saving ? (
                    <LoaderCircle className="spin" />
                  ) : recording ? (
                    <Button variant="destructive" onClick={() => abort.current?.abort()}>
                      <Square />
                      {tr("Cancel", "Скасувати")}
                    </Button>
                  ) : live ? (
                    <Button
                      disabled={!host || !stream || busy || !isAssigned || rehearsing}
                      onClick={() => control("play")}
                    >
                      <Radio />
                      {host
                        ? tr("Record together", "Записати разом")
                        : tr("Waiting for host", "Чекаємо на ведучого")}
                    </Button>
                  ) : (
                    <Button
                      className="capture"
                      disabled={!stream || !myLine || busy || rehearsing}
                      onClick={() => record(line)}
                    >
                      <Mic2 />
                      {!myLine
                        ? tr("Another actor’s line", "Чужа репліка")
                        : lineTakes.length
                          ? tr("Re-record", "Перезаписати")
                          : tr("Record line", "Записати репліку")}
                    </Button>
                  )}
                  {!recording && lineState?.take_id && canEdit && lineState.status !== "approved" && (
                    <Button
                      disabled={busy || rehearsing}
                      onClick={() =>
                        run(async () => {
                          await api(`sessions/${id}/line`, {
                            lineId: line.id,
                            takeId: lineState.take_id,
                            status: "approved",
                          });
                          if (nextLine) selectLine(nextLine, true);
                          else if (approved + 1 === scene.lines.length)
                            finalRef.current?.scrollIntoView({ block: "nearest" });
                        })
                      }
                    >
                      <Check />
                      {approvalLabel}
                    </Button>
                  )}
                </LineTracks>
              </div>
              <div className="studio-lower">
                <div className="panel line-list-panel">
                  <div className="panel-title">
                    <h3>{tr("Script", "Сценарій")}</h3>
                    {session.members.length > 1 && (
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
                    )}
                  </div>
                  {scene.lines.length > 10 && (
                    <Input
                      type="search"
                      value={lineSearch}
                      placeholder={tr("Find a line or role", "Знайти репліку чи роль")}
                      aria-label={tr("Find a line or role", "Знайти репліку чи роль")}
                      onChange={(event) => setLineSearch(event.target.value)}
                    />
                  )}
                  <div className="line-list">
                    {visibleLines
                      .filter(
                        (l) =>
                          !lineSearch.trim() ||
                          [
                            numberById.get(l.id),
                            time(l.start),
                            scene.characters.find((c) => c.id === l.characterId)?.name,
                            session.mode !== "blind" && session.mode !== "improv" ? l.text : "",
                          ]
                            .join(" ")
                            .toLowerCase()
                            .includes(lineSearch.trim().toLowerCase()),
                      )
                      .map((l) => {
                        const c = scene.characters.find((c) => c.id === l.characterId),
                          state = stateById.get(l.id);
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
                                numberById.get(l.id)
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
                  <h3>{tr("Final video", "Готове відео")}</h3>
                  <p>
                    {complete
                      ? host
                        ? tr("Ready to export.", "Можна експортувати.")
                        : tr("Waiting for the host to export.", "Чекаємо на експорт ведучого.")
                      : tr(
                          `Lines left to approve · ${scene.lines.length - approved}`,
                          `Залишилося підтвердити · ${scene.lines.length - approved}`,
                        )}
                    <br />
                    {scene.background && background > 0
                      ? tr("Recorded voices + background", "Записані голоси й фон")
                      : tr("Recorded voices only · no background", "Лише записані голоси · без фону")}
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
                    <Button variant="ghost" onClick={() => exportAbort.current?.abort()}>
                      {tr("Cancel", "Скасувати")}
                    </Button>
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
                      disabled={busy || rehearsing || !session.takes.length || preview?.key === mixKey}
                      onClick={() => prepareAudio(false)}
                    >
                      <Volume2 />
                      {tr("Preview mix", "Прослухати мікс")}
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={busy || rehearsing || !session.takes.length}
                      onClick={() => prepareAudio(true)}
                    >
                      <Download />
                      WAV
                    </Button>
                    {host && (
                      <Button disabled={!complete || busy || rehearsing} onClick={exportVideo}>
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
                        "Includes the selected takes. Unrecorded lines are silent.",
                        "У міксі звучать вибрані дублі. Незаписані репліки пропущено.",
                      )}
                    </p>
                  </div>
                )}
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
              <video
                className="premiere-video"
                ref={premiereRef}
                src={`/api/media/${session.render_id}`}
                controlsList="nodownload"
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
              <div className="premiere-actions">
                {host && session.members.length > 1 && (
                  <Button variant="secondary" onClick={() => control("play")} disabled={working}>
                    <Play />
                    {tr("Watch together", "Дивитися разом")}
                  </Button>
                )}
                <Button
                  onClick={() =>
                    run(async () => {
                      if (!session.render_id) return;
                      const controller = new AbortController();
                      downloadAbort.current = controller;
                      setDownloadProgress(0);
                      try {
                        const blob = await fetchRender(session.render_id, controller.signal, setDownloadProgress);
                        const ext = blob.type === "video/mp4" ? "mp4" : blob.type === "video/quicktime" ? "mov" : "webm";
                        download(blob, `dubroom.${ext}`);
                      } catch {
                        if (!controller.signal.aborted)
                          throw new Error(tr("Couldn't download the complete video. Try again.", "Не вдалося завантажити відео повністю. Спробуй ще раз."));
                      } finally {
                        downloadAbort.current = null;
                        if (mounted.current) setDownloadProgress(null);
                      }
                    })
                  }
                  disabled={working}
                >
                  <Download />
                  {downloadProgress === null
                    ? tr("Download video", "Завантажити відео")
                    : `${tr("Downloading", "Завантаження")} ${Math.floor(downloadProgress * 100)}%`}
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
                <Button variant="ghost" onClick={() => onRematch(scene, session.members.length === 1)}>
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
        {(session.phase === "lobby" || (session.members.length > 1 && showTeam)) && (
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
                <h3>{tr("Room chat", "Чат кімнати")}</h3>
                <Users size={17} />
              </div>
              <div
                className="chat-messages"
                ref={chatRef}
                role="log"
                aria-label={tr("Room chat", "Чат кімнати")}
              >
                {!session.messages.length && (
                  <p className="chat-empty">{tr("No messages yet.", "Повідомлень ще немає.")}</p>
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
        )}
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
            <DialogTitle>{tr("Share your dub", "Поділитися озвученням")}</DialogTitle>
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
                const result = await api<{ id: string }>(`sessions/${id}/publish`, {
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
