// Static asset hosts can return 200 even for a byte-range request. In that case
// Chromium resets video.currentTime to zero. Buffer the small catalog excerpt
// once so the browser can seek locally. Uploaded media has its own 206 endpoint.
export function isCatalogClip(src: string) {
  return /^\/scenes\/[\w-]+\.mp4$/.test(src);
}

export async function catalogClipUrl(src: string, signal: AbortSignal) {
  try {
    const response = await fetch(src, { signal });
    if (!response.ok) throw new Error();
    const blob = await response.blob();
    signal.throwIfAborted();
    if (!blob.size || !blob.type.startsWith("video/")) throw new Error();
    return URL.createObjectURL(blob);
  } catch {
    signal.throwIfAborted();
    throw new Error("The video could not load. Check your connection.");
  }
}
