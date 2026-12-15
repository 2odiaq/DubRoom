export class ApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

export async function api<T = unknown>(
  path: string,
  body?: unknown,
  method?: string,
  signal?: AbortSignal,
): Promise<T> {
  const timeout = AbortSignal.timeout(body instanceof FormData || path === "transcribe" ? 180_000 : 25_000);
  const res = await fetch(`/api/${path}`, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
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
    signal?.throwIfAborted();
    if (error instanceof DOMException && error.name === "TimeoutError")
      throw new Error(
        "Request timed out. Check your progress and try again.",
      );
    throw new Error("Can’t reach the server. Check your connection.");
  });
  const data = await res.json().catch(() => {
    if (res.status === 413)
      throw new Error("The server rejected the upload because the file was too large.");
    throw new Error("The server is temporarily unavailable. Try again.");
  });
  if (!res.ok) {
    const error = (data as { error?: string } | null)?.error;
    throw new ApiError(res.status, error || "Could not complete the action.");
  }
  return data as T;
}
