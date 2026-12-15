"use client";
import { useEffect, useRef, useState } from "react";
import { useLocale } from "@/lib/locale";

type GoogleWindow = Window & {
  google?: { accounts: { id: {
    initialize(config: {
      client_id: string;
      nonce: string;
      callback: (result: { credential: string }) => void;
    }): void;
    renderButton(node: HTMLElement, options: Record<string, string>): void;
  }}};
};

function loadGoogle() {
  const get = () => (window as GoogleWindow).google?.accounts.id;
  if (get()) return Promise.resolve(get());
  return new Promise<ReturnType<typeof get>>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = () => resolve(get());
    script.onerror = reject;
    document.head.appendChild(script);
  });
}

export default function GoogleLogin({ returnTo }: { returnTo: string }) {
  const { t } = useLocale();
  const button = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState("loading");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    const node = button.current!;
    async function start() {
      const response = await fetch("/api/auth/start", { method: "POST", signal });
      if (!response.ok) throw new Error();
      const { clientId, nonce } = await response.json() as { clientId: string; nonce: string };
      const google = await loadGoogle();
      if (!google) throw new Error();
      if (signal.aborted) return;
      google.initialize({
        client_id: clientId, nonce,
        async callback({ credential }) {
          if (signal.aborted) return;
          setStatus("loading");
          try {
            const result = await fetch("/api/auth/google", {
              method: "POST", body: credential, signal,
            });
            if (!result.ok) throw new Error();
            const next = new URL(returnTo, location.origin);
            location.assign(next.origin === location.origin ? next.href : "/");
          } catch {
            if (!signal.aborted) setStatus("error");
          }
        },
      });
      setStatus("ready");
      google.renderButton(node, { theme: "outline", size: "large", shape: "pill" });
    }
    start().catch(() => { if (!signal.aborted) setStatus("error"); });
    return () => { controller.abort(); node.replaceChildren(); };
  }, [returnTo, attempt]);

  return <div aria-live="polite">
    <div ref={button} hidden={status === "error"} />
    {status === "loading" && t("Connecting to Google…", "Підключення до Google…")}
    {status === "error" && <button type="button" onClick={() => {
      setStatus("loading");
      retry(n => n + 1);
    }}>
      {t("Google sign-in failed. Try again", "Не вдалося увійти через Google. Спробувати ще раз")}
    </button>}
  </div>;
}
