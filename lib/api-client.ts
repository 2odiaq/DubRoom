export async function api<T = any>(
  path: string,
  body?: unknown,
  method?: string,
): Promise<T> {
  const res = await fetch(`/api/${path}`, {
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
  });
  const data: any = await res
    .json()
    .catch(() => ({ error: "Сервер тимчасово недоступний. Спробуй ще раз." }));
  if (!res.ok) throw new Error(data.error || "Не вдалося виконати дію.");
  return data;
}
