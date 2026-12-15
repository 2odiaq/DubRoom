import { api, ApiError } from "./api-client";
import { fileLimits, MiB, partBytes, type MediaKind } from "./media-limits";

type Ticket = { mediaId: string; uploadId: string };

export async function uploadMedia<T = { id: string; url: string }>(
  file: Blob,
  kind: MediaKind,
  fields: Record<string, string> = {},
  onProgress?: (progress: number) => void,
  path = "upload",
  signal?: AbortSignal,
) {
  const limit = fileLimits[kind];
  if (file.size > limit * MiB) throw new Error(`The maximum file size is ${limit} MB.`);
  const form = new FormData();
  form.set("kind", kind);
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  signal?.throwIfAborted();
  let ticket: Ticket | undefined;
  try {
    if (file.size <= partBytes) {
      form.set("file", file);
    } else {
      ticket = await api<Ticket>("upload/start", { kind, mime: file.type.split(";")[0], size: file.size });
      form.set("mediaId", ticket.mediaId);
      form.set("uploadId", ticket.uploadId);
      for (let offset = 0; offset < file.size; offset += partBytes) {
        const part = new FormData();
        part.set("uploadId", ticket.uploadId);
        part.set("number", String(1 + offset / partBytes));
        part.set("file", file.slice(offset, offset + partBytes));
        // Replacing a numbered part is safe even if the first response was lost.
        for (let attempt = 0; ; attempt++) {
          signal?.throwIfAborted();
          try {
            const { etag } = await api<{ etag: string }>(
              `upload/${ticket.mediaId}/part`,
              part,
              "POST",
              signal,
            );
            form.append("etag", etag);
            break;
          } catch (e) {
            if (attempt >= 2 || (e instanceof ApiError && e.status < 500)) throw e;
          }
        }
        onProgress?.(Math.min(0.99, (offset + partBytes) / file.size));
      }
    }
    signal?.throwIfAborted();
    const result = await api<T>(path, form, "POST", signal);
    onProgress?.(1);
    return result;
  } catch (error) {
    if (ticket) {
      const cancel = new FormData();
      cancel.set("uploadId", ticket.uploadId);
      await api(`upload/${ticket.mediaId}/abort`, cancel).catch(() => {});
    }
    signal?.throwIfAborted();
    throw error;
  }
}
