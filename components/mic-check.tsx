"use client";
import { useLocale } from "@/lib/locale";
import { useEffect, useRef, useState } from "react";
import { Mic2, Square, SlidersHorizontal, Headphones, CheckCircle2, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { recordAudio, supportedMime } from "@/lib/audio";
export function MicCheck({
  onStream,
  onTesting,
  compact = false,
  locked = false,
}: {
  onStream?: (s: MediaStream | null) => void;
  onTesting?: (value: boolean) => void;
  compact?: boolean;
  locked?: boolean;
}) {
  const { t: tr, message: localizeError } = useLocale();
  const [level, setLevel] = useState(0),
    [active, setActive] = useState(false),
    [error, setError] = useState<string | [string, string]>(""),
    [devices, setDevices] = useState<MediaDeviceInfo[]>([]),
    [device, setDevice] = useState("default"),
    [busy, setBusy] = useState(false),
    [expanded, setExpanded] = useState(false),
    [testProgress, setTestProgress] = useState<number | null>(null),
    [sample, setSample] = useState("");
  const stream = useRef<MediaStream | null>(null),
    context = useRef<AudioContext | null>(null),
    frame = useRef(0),
    abort = useRef<AbortController | null>(null),
    sampleRef = useRef("");
  const alive = useRef(true);
  const onStreamRef = useRef(onStream);
  useEffect(() => {
    onStreamRef.current = onStream;
  }, [onStream]);
  useEffect(() => {
    if (locked) abort.current?.abort();
  }, [locked]);
  const stop = () => {
    abort.current?.abort();
    cancelAnimationFrame(frame.current);
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    if (sampleRef.current) URL.revokeObjectURL(sampleRef.current);
    sampleRef.current = "";
    setSample("");
    void context.current?.close();
    context.current = null;
    onStreamRef.current?.(null);
    setActive(false);
    setLevel(0);
  };
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      abort.current?.abort();
      cancelAnimationFrame(frame.current);
      stream.current?.getTracks().forEach((t) => t.stop());
      void context.current?.close();
      if (sampleRef.current) URL.revokeObjectURL(sampleRef.current);
      onStreamRef.current?.(null);
    };
  }, []);
  async function connect(selected = device) {
    setBusy(true);
    setError("");
    stop();
    try {
      if (!navigator.mediaDevices?.getUserMedia)
        throw new Error(
          tr(
            "Microphone access requires HTTPS or localhost.",
            "Для мікрофона потрібен HTTPS або localhost.",
          ),
        );
      if (!supportedMime())
        throw new Error("This browser does not support recording. Try Chrome, Edge or Safari.");
      const s = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: selected === "default" ? undefined : { exact: selected },
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: false,
        },
      });
      if (!alive.current) {
        s.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = s;
      s.getAudioTracks().forEach((t) =>
        t.addEventListener(
          "ended",
          () => {
            if (alive.current && stream.current === s) {
              stop();
              setDevice("default");
              setError([
                "Microphone disconnected. Reconnect it to continue.",
                "Мікрофон від’єднано. Під’єднай його знову.",
              ]);
            }
          },
          { once: true },
        ),
      );
      context.current = new AudioContext();
      await context.current.resume();
      if (!alive.current || stream.current !== s) {
        s.getTracks().forEach((t) => t.stop());
        return;
      }
      const analyser = context.current.createAnalyser();
      analyser.fftSize = 256;
      context.current.createMediaStreamSource(s).connect(analyser);
      const data = new Uint8Array(256);
      let last = 0;
      const tick = (t: number) => {
        if (t - last > 80) {
          analyser.getByteTimeDomainData(data);
          let power = 0;
          for (const n of data) power += ((n - 128) / 128) ** 2;
          setLevel(Math.min(100, Math.sqrt(power / data.length) * 300));
          last = t;
        }
        frame.current = requestAnimationFrame(tick);
      };
      frame.current = requestAnimationFrame(tick);
      const inputs = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      if (!alive.current || stream.current !== s) return;
      setDevices(inputs.filter((d) => d.kind === "audioinput" && d.deviceId));
      setActive(true);
      onStreamRef.current?.(s);
    } catch (e) {
      stop();
      setDevice("default");
      setError(
        e instanceof Error && e.name === "NotAllowedError"
          ? [
              "Allow microphone access in this site's settings.",
              "Доступ до мікрофона не надано. Дозволь його у налаштуваннях цього сайту.",
            ]
          : e instanceof Error && (e.name === "NotFoundError" || e.name === "OverconstrainedError")
            ? [
                "No microphone found. Connect one and try again.",
                "Мікрофон не знайдено. Під’єднай його та спробуй ще раз.",
              ]
            : e instanceof Error
              ? e.message
              : ["Microphone unavailable.", "Мікрофон недоступний."],
      );
    } finally {
      setBusy(false);
    }
  }
  async function test() {
    if (!stream.current || locked || busy) return;
    setBusy(true);
    setTestProgress(0);
    onTesting?.(true);
    setError("");
    abort.current = new AbortController();
    try {
      const result = await recordAudio(stream.current, 4, abort.current.signal, setTestProgress);
      if (!alive.current || abort.current.signal.aborted) return;
      if (sampleRef.current) URL.revokeObjectURL(sampleRef.current);
      sampleRef.current = URL.createObjectURL(result.blob);
      setSample(sampleRef.current);
    } catch (e) {
      if (e instanceof Error && e.name !== "AbortError") setError(e.message);
    } finally {
      setBusy(false);
      setTestProgress(null);
      onTesting?.(false);
    }
  }
  const showSettings = !compact || expanded;
  return (
    <div className={`mic-check ${compact ? "compact" : ""}`}>
      <div className="panel-title mic-title">
        {active ? <CheckCircle2 size={17} className="success" /> : <Headphones size={19} />}
        <h3>
          {compact && active
            ? tr("Microphone on", "Мікрофон увімкнено")
            : tr("Microphone check", "Перевірка мікрофона")}
        </h3>
      </div>
      {(!active || showSettings) && (
        <p className="muted">
          {tr(
            "Wear headphones to keep the scene audio out of your recording.",
            "Одягни навушники, щоб звук сцени не потрапляв у запис.",
          )}
        </p>
      )}
      {active ? (
        <>
          {showSettings && (
            <Select
              value={device}
              onValueChange={(v) => {
                setDevice(v);
                void connect(v);
              }}
              disabled={busy || locked}
            >
              <SelectTrigger className="full-width" aria-label={tr("Microphone", "Мікрофон")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="default">
                  {tr("Default microphone", "Мікрофон за замовчуванням")}
                </SelectItem>
                {devices
                  .filter((d) => d.deviceId !== "default")
                  .map((d) => (
                    <SelectItem key={d.deviceId} value={d.deviceId}>
                      {d.label || tr("Microphone", "Мікрофон")}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          )}
          <div
            className="mic-meter"
            role="meter"
            aria-label={tr("Microphone level", "Рівень мікрофона")}
            aria-valuenow={Math.round(level)}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            {Array.from({ length: 30 }, (_, i) => (
              <span
                key={i}
                style={{
                  background: (i * 100) / 30 < level ? (level > 90 ? "#fb7185" : "#b8ed95") : undefined,
                }}
              />
            ))}
          </div>
          <div className="mic-label">
            {level > 90
              ? tr("Too loud. Move the microphone farther away.", "Надто голосно — відсунь мікрофон")
              : level > 7
                ? tr("Your level is good", "Тебе добре чути")
                : tr("Say a few words", "Скажи кілька слів")}
          </div>
          {compact && (
            <Button
              variant="ghost"
              className="mic-expand"
              title={expanded ? tr("Collapse", "Згорнути") : tr("Test & settings", "Тест і налаштування")}
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
              disabled={busy || locked}
            >
              <SlidersHorizontal />
              {expanded ? tr("Collapse", "Згорнути") : tr("Test & settings", "Тест і налаштування")}
            </Button>
          )}
          {showSettings && (
            <div className="button-row">
              <Button
                variant="secondary"
                onClick={testProgress === null ? test : () => abort.current?.abort()}
                disabled={locked}
              >
                {testProgress === null ? <Mic2 /> : <Square />}
                {testProgress === null
                  ? tr("Record a test · 4 s", "Тестовий запис · 4 с")
                  : tr(
                      `Cancel · ${Math.ceil(4 * (1 - testProgress))} s`,
                      `Скасувати · ${Math.ceil(4 * (1 - testProgress))} с`,
                    )}
              </Button>
              <Button variant="ghost" onClick={stop} disabled={busy || locked}>
                {tr("Turn off", "Вимкнути")}
              </Button>
            </div>
          )}
          {showSettings && sample && !locked && testProgress === null && (
            <audio
              controls
              aria-label={tr("Test recording", "Тестовий запис")}
              src={sample}
              className="full-width"
            />
          )}
        </>
      ) : (
        <Button className="mic-connect" onClick={() => connect()} disabled={busy || locked}>
          <Mic2 />
          {busy ? tr("Connecting…", "Підключаємо…") : tr("Enable microphone", "Увімкнути мікрофон")}
        </Button>
      )}
      {error && (
        <p className="inline-error" role="alert">
          <AlertCircle size={16} />
          {Array.isArray(error) ? tr(...error) : localizeError(error)}
        </p>
      )}
    </div>
  );
}
