export async function api<T = unknown>(
  path: string,
  body?: unknown,
  method?: string,
): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    signal: AbortSignal.timeout?.(
      body instanceof FormData || path === "transcribe" ? 180_000 : 25_000,
    ),
    method: method || (body === undefined ? "GET" : "POST"),
    headers:
      body instanceof FormData
        ? undefined
        : body === undefined
          ? undefined
          : { "Content-Type": "application/json" },
    body:
      body === undefined
        ? undefined
        : body instanceof FormData
          ? body
          : JSON.stringify(body),
  }).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === "TimeoutError")
      throw new Error(
        "Сервер не відповів вчасно. Перевір стан і повтори спробу.",
      );
    throw new Error("Немає зв’язку з сервером. Перевір підключення.");
  });
  const data = await res.json().catch(() => {
    if (res.status === 413)
      throw new Error("Сервер відхилив завантаження через розмір файлу.");
    throw new Error("Сервер тимчасово недоступний. Спробуй ще раз.");
  });
  if (!res.ok) {
    const error = (data as { error?: string } | null)?.error;
    throw new Error(error || "Не вдалося виконати дію.");
  }
  return data as T;
}
