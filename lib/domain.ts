import { maxLines, maxSeconds } from "./media-limits";
import { formatLabel } from "./language";
import { z } from "zod";
import type { Line, Scene } from "./types";
const safeId = z
  .string()
  .regex(/^[a-zA-Z0-9_-]{1,80}$/)
  .refine(
    (s) => !["__proto__", "constructor", "prototype"].includes(s),
    "Invalid identifier.",
  );
export const lineSchema = z.object({
  id: safeId,
  characterId: safeId,
  text: z.string().trim().min(1).max(1500),
  start: z.number().finite().min(0).max(maxSeconds),
  end: z.number().finite().min(0.1).max(maxSeconds),
});
export const sceneSchema = z
  .object({
    id: z.string().max(100),
    title: z.string().trim().min(2).max(100),
    description: z.string().max(1000),
    genre: z.string().max(40).transform((value) => formatLabel(value, "en")),
    difficulty: z.string().transform((value) => formatLabel(value, "en")).pipe(
      z.enum(["Easy", "Medium", "Hard"]),
    ),
    language: z.string().max(40),
    duration: z.number().finite().min(1).max(maxSeconds),
    offset: z.number().finite().min(0).max(3600),
    image: z.string().max(1000),
    video: z.string().max(1000),
    reference: z.string().max(1000).optional(),
    background: z.string().max(1000).optional(),
    characters: z
      .array(
        z.object({
          id: safeId,
          name: z.string().trim().min(1).max(60),
          color: z.string().regex(/^#[a-fA-F0-9]{6}$/),
        }),
      )
      .min(1)
      .max(12),
    lines: z.array(lineSchema).min(1).max(maxLines),
    tags: z.array(z.string().max(40)).max(10),
    author: z.string().max(100),
    source: z.string().max(1000),
    license: z.string().max(100),
    version: z.number().int().min(1),
    visibility: z.enum(["private", "unlisted", "public"]).optional(),
    owner: z.string().optional(),
  })
  .superRefine((s, ctx) => {
    const ids = new Set(s.characters.map((c) => c.id));
    if (
      ids.size !== s.characters.length ||
      new Set(s.lines.map((l) => l.id)).size !== s.lines.length
    )
      ctx.addIssue({
        code: "custom",
        message: "Line and character IDs must be unique.",
      });
    s.lines.forEach((l, i) => {
      if (!ids.has(l.characterId) || l.end <= l.start || l.end > s.duration)
        ctx.addIssue({
          code: "custom",
          path: ["lines", i],
          message: "Check the character and timing for each line.",
        });
    });
  });
export function workload(lines: Line[]) {
  return {
    lines: lines.length,
    words: lines.reduce(
      (n, l) => n + l.text.trim().split(/\s+/u).filter(Boolean).length,
      0,
    ),
    seconds: lines.reduce((n, l) => n + l.end - l.start, 0),
  };
}
export function fairAssign(
  scene: Scene,
  players: string[],
  phrases = false,
  random = () => crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296,
) {
  if (!players.length) throw new Error("At least one participant is required.");
  const total = workload(scene.lines);
  const units = (
    phrases
      ? scene.lines.map((l) => [l])
      : scene.characters.map((c) =>
          scene.lines.filter((l) => l.characterId === c.id),
        )
  )
    .filter((x) => x.length)
    .map((lines) => {
      const w = workload(lines);
      return {
        lines,
        weight:
          (0.6 * w.seconds) / (total.seconds || 1) +
          (0.3 * w.words) / (total.words || 1) +
          (0.1 * w.lines) / (total.lines || 1),
      };
    });
  let best: Record<string, string> = {};
  let score = Infinity;
  for (let trial = 0; trial < 64; trial++) {
    const loads = players.map((id) => ({ id, weight: 0, tie: random() }));
    const assigned: Record<string, string> = {};
    const order = units
      .map((u) => ({
        ...u,
        priority: u.weight * (trial ? 0.85 + 0.3 * random() : 1),
      }))
      .sort((a, b) => b.priority - a.priority);
    for (const unit of order) {
      loads.sort((a, b) => a.weight - b.weight || a.tie - b.tie);
      const p = loads[0];
      unit.lines.forEach((l) => (assigned[l.id] = p.id));
      p.weight += unit.weight;
      p.tie = random();
    }
    const variance = loads.reduce(
      (n, p) => n + (p.weight - 1 / players.length) ** 2,
      0,
    );
    if (variance < score) {
      score = variance;
      best = assigned;
    }
  }
  return best;
}
export function balance(
  scene: Scene,
  assignments: Record<string, string>,
  players: string[],
) {
  if (!players.length) return 0;
  const loads = players.map(
    (p) => workload(scene.lines.filter((l) => assignments[l.id] === p)).seconds,
  );
  const max = Math.max(...loads);
  return max ? Math.round((Math.min(...loads) / max) * 100) : 0;
}
export function parseSrt(input: string, characterId: string): Line[] {
  const stamp = (s: string) => {
    // Both SRT (comma) and WebVTT (dot, optional hours) use clock time.
    const m = /^(?:(\d{1,3}):)?([0-5]?\d):([0-5]\d)(?:[,.](\d{1,3}))?$/.exec(s);
    if (!m) return NaN;
    return (
      Number(m[1] ?? 0) * 3600 +
      Number(m[2]) * 60 +
      Number(m[3]) +
      Number((m[4] ?? "").padEnd(3, "0")) / 1000
    );
  };
  return input
    .replace(/\r/g, "")
    .trim()
    .split(/\n\s*\n/)
    .flatMap((block, i) => {
      const rows = block.split("\n");
      const n = rows.findIndex((r) => r.includes("-->"));
      if (n < 0) return [];
      if (rows[n].split("-->").length !== 2) return [];
      const [a, b] = rows[n].split("-->").map((x) => x.trim().split(/\s/)[0]);
      const start = stamp(a),
        end = stamp(b);
      const text = rows
        .slice(n + 1)
        .join(" ")
        .replace(/<[^>]+>/g, "")
        .trim();
      return Number.isFinite(start) &&
        Number.isFinite(end) &&
        end > start &&
        text
        ? [{ id: `srt-${i}`, characterId, text, start, end }]
        : [];
    });
}
export function toSrt(lines: Line[]) {
  const stamp = (n: number) => {
    const ms = Math.round(n * 1000);
    return (
      `${Math.floor(ms / 3600000)
        .toString()
        .padStart(2, "0")}:${Math.floor(ms / 60000) % 60}`.replace(
        /:(\d)$/g,
        ":0$1",
      ) +
      `:${Math.floor(ms / 1000) % 60}`.replace(/:(\d)$/g, ":0$1") +
      "," +
      (ms % 1000).toString().padStart(3, "0")
    );
  };
  return [...lines]
    .sort((a, b) => a.start - b.start)
    .map((l, i) => `${i + 1}\n${stamp(l.start)} --> ${stamp(l.end)}\n${l.text}`)
    .join("\n\n");
}
