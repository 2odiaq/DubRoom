import { fileLimits, MiB } from "./media-limits";

const chunkSize = 4 * MiB;

// Render IDs are immutable. Never hand a partial response to the save dialog,
// even if a truncated stream ended cleanly without a network error.
export async function fetchRender(
  id: string,
  signal: AbortSignal,
  onProgress: (progress: number) => void,
  request: typeof fetch = fetch,
) {
  const parts: Blob[] = [];
  let total = 0;
  let offset = 0;
  let mime = "";
  do {
    const end = offset + chunkSize - 1;
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      let response: Response | undefined;
      try {
        response = await request(`/api/media/${id}?download=1`, {
          cache: "no-store",
          headers: { Range: `bytes=${offset}-${end}` },
          signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
        });
        const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("Content-Range") ?? "");
        const type = response.headers.get("Content-Type")?.split(";")[0];
        const size = Number(range?.[3]);
        const last = Math.min(end, size - 1);
        if (
          response.status !== 206 || !range || Number(range[1]) !== offset ||
          Number(range[2]) !== last || size <= offset || size > fileLimits.render * MiB ||
          (total && total !== size) || (mime && mime !== type) ||
          (type !== "video/mp4" && type !== "video/webm" && type !== "video/quicktime")
        ) {
          await response.body?.cancel();
          throw new Error("Invalid video range");
        }
        const part = await response.blob();
        if (part.size !== last + 1 - offset) throw new Error("Incomplete video range");
        parts.push(part);
        total = size;
        mime = type;
        offset += part.size;
        break;
      } catch (error) {
        signal.throwIfAborted();
        const status = response?.status ?? 0;
        if (attempt >= 2 || (status >= 400 && status < 500 && status !== 408 && status !== 429))
          throw error;
        await new Promise((resolve) => setTimeout(resolve, 300 * 2 ** attempt));
      }
    }
    onProgress(offset / total);
  } while (offset < total);
  signal.throwIfAborted();
  const file = new Blob(parts, { type: mime });
  if (file.size !== total) throw new Error("Incomplete video");
  return file;
}
