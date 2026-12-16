// Some AVC downloads give the first predicted frame after each keyframe
// the keyframe's presentation time. Firefox then skips to the next keyframe
// (or EOF). Repair only a provable duplicate + hole on a constant-rate grid.
// Never decode or rewrite the encoded samples, audio or subtitle tracks.
import { MiB, maxSeconds } from "./media-limits";

type Box = { start: number; end: number };
const tag = (data: DataView, start: number) =>
  String.fromCharCode(...new Uint8Array(data.buffer, data.byteOffset + start, 4));

function child(data: DataView, parent: Box, type: string, start = parent.start + 8): Box | undefined {
  while (start + 8 <= parent.end) {
    const size = data.getUint32(start);
    if (size < 8 || start + size > parent.end) return;
    if (tag(data, start + 4) === type) return { start, end: start + size };
    start += size;
  }
}

function table(data: DataView, parent: Box, type: string, stride: number) {
  const box = child(data, parent, type);
  if (!box || box.end < box.start + 16 || data.getUint8(box.start + 8) !== 0) return;
  const count = data.getUint32(box.start + 12);
  if (box.start + 16 + count * stride !== box.end) return;
  return { ...box, count, entry: box.start + 16 };
}

function correctedMovie(bytes: ArrayBuffer) {
  const data = new DataView(bytes);
  const movie = { start: 0, end: data.byteLength };
  if (child(data, movie, "mvex")) return; // fragment timing lives elsewhere
  let track = child(data, movie, "trak");
  while (track) {
    const media = child(data, track, "mdia");
    const handler = media && child(data, media, "hdlr");
    if (media && handler && handler.start + 20 <= handler.end && tag(data, handler.start + 16) === "vide") {
      const info = child(data, media, "minf");
      const samples = info && child(data, info, "stbl");
      if (!info || !samples) return;
      return correctOffsets(bytes, data, [movie, track, media, info, samples]);
    }
    track = child(data, movie, "trak", track.end);
  }
}

function correctOffsets(bytes: ArrayBuffer, data: DataView, path: Box[]) {
  const samples = path[path.length - 1];
  const timing = table(data, samples, "stts", 8);
  const composition = table(data, samples, "ctts", 8);
  const sync = table(data, samples, "stss", 4);
  if (timing?.count !== 1 || !composition?.count || !sync?.count) return;
  const count = data.getUint32(timing.entry);
  const step = data.getUint32(timing.entry + 4);
  if (
    !step || count > maxSeconds * 240 || composition.count > count || sync.count > count ||
    data.getUint32(composition.entry + 4) !== step
  ) return;

  // Decode order differs from display order for B-frames. Leave those frames
  // exactly where they are and assign only the duplicate to the missing slot.
  const offsets = new Uint32Array(count);
  const used = new Uint8Array(count);
  const duplicates: number[] = [];
  let i = 0, key = 0;
  for (let pos = composition.entry; pos < composition.end; pos += 8) {
    const length = data.getUint32(pos);
    const offset = data.getUint32(pos + 4);
    if (!length || i + length > count || offset % step) return;
    const end = i + length;
    for (; i < end; i++) {
      const slot = i + offset / step - 1;
      if (slot < 0 || slot >= count) return;
      if (used[slot]) {
        // stss sample numbers are one-based, so i names the preceding sample.
        while (key < sync.count && data.getUint32(sync.entry + key * 4) < i) key++;
        if (
          offset || offsets[i - 1] !== step || key === sync.count ||
          data.getUint32(sync.entry + key * 4) !== i
        ) return;
        duplicates.push(i);
      }
      used[slot] = 1;
      offsets[i] = offset;
    }
  }
  if (i !== count || !duplicates.length) return;
  let gap = 0;
  for (const duplicate of duplicates) {
    while (used[gap]) gap++;
    const distance = gap - duplicate + 1;
    if (distance < 1 || distance > 16 || distance * step > 0xffffffff) return;
    offsets[duplicate] = distance * step;
    gap++;
  }

  // Repack the run-length encoded offsets. Only the ctts box and its
  // enclosing sizes can change. Chunk offsets still refer to the same mdat.
  const runs: number[] = [];
  for (const offset of offsets) {
    if (runs[runs.length - 1] === offset) runs[runs.length - 2]++;
    else runs.push(1, offset);
  }
  const delta = runs.length * 4 - composition.count * 8;
  const result = new Uint8Array(bytes.byteLength + delta);
  result.set(new Uint8Array(bytes, 0, composition.entry));
  result.set(new Uint8Array(bytes, composition.end), composition.end + delta);
  const output = new DataView(result.buffer);
  for (const box of [...path, composition]) output.setUint32(box.start, box.end - box.start + delta);
  output.setUint32(composition.start + 12, runs.length / 2);
  runs.forEach((value, j) => output.setUint32(composition.entry + 4 * j, value));
  return result;
}

type Read = (start: number, end: number) => Promise<ArrayBuffer>;

async function findRepair(read: Read, signal: AbortSignal) {
  signal.throwIfAborted();
  let start = 0;
  let base = 0;
  let data = new DataView(await read(0, 32768));
  if (data.byteLength < 8 || tag(data, 4) !== "ftyp") return;
  // Skip over video payloads using box sizes. Bound the work on malformed files.
  for (let i = 0; i < 32; i++) {
    signal.throwIfAborted();
    if (start + 8 > base + data.byteLength) {
      base = start;
      data = new DataView(await read(base, base + 32768));
      if (data.byteLength < 8) return;
    }
    const size = data.getUint32(start - base);
    if (size < 8) return;
    if (tag(data, start - base + 4) === "moov") {
      if (size > 8 * MiB) return;
      const end = start + size;
      const bytes = end <= base + data.byteLength
        ? new Uint8Array(data.buffer, start - base, size).slice().buffer
        : await read(start, end);
      signal.throwIfAborted();
      if (bytes.byteLength !== size) return;
      const fixed = correctedMovie(bytes);
      if (!fixed) return;
      return (file: Blob) => {
        if (end === file.size || fixed.byteLength === size)
          return new Blob([file.slice(0, start), fixed, file.slice(end)], { type: file.type });
        if (fixed.byteLength < size) {
          const free = new DataView(new ArrayBuffer(4));
          free.setUint32(0, size - fixed.byteLength);
          return new Blob([file.slice(0, start), fixed, free, "free",
            file.slice(start + fixed.byteLength + 8)], { type: file.type });
        }
        // Fast-start movie before the media payload: retain its original space
        // as a free box and append the new index so no chunk addresses shift.
        return new Blob([file.slice(0, start + 4), "free", file.slice(start + 8), fixed], { type: file.type });
      };
    }
    start += size;
  }
}

export async function prepareClip(file: File, signal: AbortSignal): Promise<File> {
  if (file.type.split(";")[0] !== "video/mp4") return file;
  const repair = await findRepair((start, end) => file.slice(start, end).arrayBuffer(), signal);
  return repair ? new File([repair(file)], file.name, { type: file.type, lastModified: file.lastModified }) : file;
}

// For previously saved scenes, use the media endpoint's range support. Only
// a file that actually needs repair is buffered. The stored scene stays intact.
export async function repairedPreview(src: string, signal: AbortSignal) {
  const repair = await findRepair(async (start, end) => {
    const response = await fetch(src, { signal, headers: { Range: `bytes=${start}-${end - 1}` } });
    if (response.status !== 206) {
      await response.body?.cancel();
      return new ArrayBuffer(0);
    }
    return response.arrayBuffer();
  }, signal);
  if (!repair) return;
  const response = await fetch(src, { signal });
  if (!response.ok) return;
  const file = await response.blob();
  signal.throwIfAborted();
  return URL.createObjectURL(repair(file));
}
