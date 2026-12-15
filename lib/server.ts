import {
  fileLimits,
  maxSeconds,
  MiB,
  partBytes,
  storageBytes,
  type MediaKind,
} from "./media-limits";
import { z } from "zod";
import { catalogAssets, resolveCatalogAssets, scenes } from "./scenes";
import { formatLabel, readLocale, localeCookie, type Locale } from "./language";
import { starterScene } from "./starter-language";
import { fairAssign, sceneSchema } from "./domain";
import type { Member, Scene, User } from "./types";
import type {
  media,
  members,
  posts,
  processing,
  sessions,
  templates,
} from "../db/schema";
type Runtime = { DB?: D1Database; BUCKET?: R2Bucket; OPENAI_API_KEY?: string };
type SessionRow = typeof sessions.$inferSelect;
type MediaRow = typeof media.$inferSelect;
type TemplateRow = typeof templates.$inferSelect;
type PostRow = typeof posts.$inferSelect;
type SnapshotRow = Pick<SessionRow, "snapshot">;
type CountRow = { n: number };
class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
function fail(status: number, message: string): never {
  throw new HttpError(status, message);
}
const uid = () => crypto.randomUUID();
const json = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
    },
  });
async function hash(value: string) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
  )
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
}
const shortText = z.string().trim().min(1).max(1000);
// The browser supplies the MIME type. Check the container header before
// storing the file or forwarding a clip to the transcription service.
async function matchesContainer(file: File, mime: string) {
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const header = String.fromCharCode(...bytes);
  const fourCC = header.slice(4, 8);
  switch (mime) {
    case "image/jpeg":
      return header.startsWith("\xff\xd8\xff");
    case "image/png":
      return header.startsWith("\x89PNG\r\n\x1a\n");
    case "image/webp":
      return header.startsWith("RIFF") && header.endsWith("WEBP");
    case "audio/wav":
    case "audio/x-wav":
      return header.startsWith("RIFF") && header.endsWith("WAVE");
    case "audio/ogg":
      return header.startsWith("OggS");
    case "audio/mpeg":
      return header.startsWith("ID3") || (bytes[0] === 255 && (bytes[1] & 224) === 224);
    case "video/webm":
    case "audio/webm":
      return header.startsWith("\x1a\x45\xdf\xa3");
    case "video/mp4":
    case "audio/mp4":
    case "video/quicktime":
      return ["ftyp", "moov", "mdat", "wide", "free"].includes(fourCC);
    default:
      return false;
  }
}
export async function handleApi(
  request: Request,
  identity: User | null,
  env: Runtime,
): Promise<Response> {
  try {
    const url = new URL(request.url);
    const languagePreference = (request.headers.get("cookie") ?? "")
      .split(";")
      .map((cookie) => cookie.trim())
      .find((cookie) => cookie.startsWith(localeCookie + "="));
    const locale = readLocale(languagePreference?.slice(localeCookie.length + 1));
    const path = url.pathname
      .replace(/^\/api\//, "")
      .split("/")
      .map(decodeURIComponent);
    const [resource, id, action] = path;
    if (request.method !== "GET") {
      const origin = request.headers.get("origin");
      if (origin && origin !== url.origin) fail(403, "Open DubRoom and try again.");
      if (Number(request.headers.get("content-length") || 0) > 26 * 1024 * 1024)
        fail(413, "This upload request is too large. Upload the file in parts.");
    }
    const db = env.DB;
    if (!db) fail(503, "Storage is temporarily unavailable. Try again later.");
    const q = (sql: string, ...args: unknown[]) => db.prepare(sql).bind(...args);
    const one = <T = Record<string, unknown>>(sql: string, ...args: unknown[]) =>
      q(sql, ...args).first<T>();
    const all = async <T = Record<string, unknown>>(sql: string, ...args: unknown[]) =>
      (await q(sql, ...args).all<T>()).results;
    const now = Date.now();
    let user = identity;
    // Polls and media requests only use the authenticated ID. Avoid a profile
    // write on every 2.5-second poll and every video byte range.
    if (user && (resource === "bootstrap" || request.method === "POST")) {
      const profile = await one<{ name: string }>(
        "SELECT name FROM profiles WHERE id=?",
        user.id,
      );
      user = { ...user, name: profile?.name ?? user.name.slice(0, 50) };
      if (!profile)
        await q(
          "INSERT INTO profiles(id,name,created_at) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING",
          user.id,
          user.name,
          now,
        ).run();
    }
    const auth = () => user || fail(401, "Sign in to save scenes and record dubs.");
    const body = async () => {
      const reader = request.body?.getReader();
      if (!reader) fail(400, "The request is missing its data.");
      let bytes = 0;
      const chunks: Uint8Array[] = [];
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > (resource === "templates" ? 1500000 : 256000)) {
          await reader.cancel();
          fail(413, "The request contains too much data.");
        }
        chunks.push(value);
      }
      try {
        return JSON.parse(await new Blob(chunks as BlobPart[]).text());
      } catch {
        return fail(400, "The data format is invalid.");
      }
    };
    const form = async () => {
      // Count bytes even for chunked requests before parsing multipart data.
      const reader = request.body?.getReader();
      if (!reader) fail(400, "Add a file.");
      let bytes = 0;
      const chunks: Uint8Array[] = [];
      while (true) {
        const { value, done } = await reader!.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 26 * 1024 * 1024) {
          await reader!.cancel();
          fail(413, "This upload request is too large. Upload the file in parts.");
        }
        chunks.push(value);
      }
      try {
        return await new Response(new Blob(chunks as BlobPart[]), {
          headers: {
            "content-type": request.headers.get("content-type") || "",
          },
        }).formData();
      } catch {
        return fail(400, "The data format is invalid.");
      }
    };
    const memberQuery = (sid: string) =>
      q(
        "SELECT s.* FROM sessions s JOIN members m ON m.session_id=s.id WHERE s.id=? AND m.user_id=?",
        sid,
        auth().id,
      );
    const requireRoom = (s?: SessionRow | null) =>
      s ?? fail(403, "This room is unavailable. Use an invitation from the host.");
    const member = async (sid: string) =>
      requireRoom(await memberQuery(sid).first<SessionRow>());
    const host = (s: SessionRow) => {
      if (s.host_id !== auth().id) fail(403, "Only the room host can do this.");
    };
    const snapshot = (row: SnapshotRow) => {
      const scene = resolveCatalogAssets(JSON.parse(row.snapshot) as Scene);
      // Older snapshots stored filter values in Ukrainian. Preserve the script.
      return {
        ...scene,
        genre: formatLabel(scene.genre, "en"),
        difficulty: formatLabel(scene.difficulty, "en"),
      };
    };
    const catalogScene = async (tid: string, language: Locale = locale) => {
      const built = scenes.find((s) => s.id === tid);
      if (built) return starterScene(built, language);
      const s = await one<SnapshotRow>(
        "SELECT snapshot FROM templates WHERE id=? AND (visibility IN ('public','unlisted') OR owner_id=?)",
        tid,
        user?.id || "",
      );
      return s ? snapshot(s) : null;
    };
    // A rematch may use a previously shared snapshot. A template link and a
    // saved bookmark must always respect the current template visibility.
    const sceneById = async (tid: string, language: Locale = locale) => {
      const current = await catalogScene(tid, language);
      if (current) return current;
      const shared = await one<SnapshotRow>(
        "SELECT snapshot FROM posts WHERE json_extract(snapshot,'$.id')=? AND visibility='public' ORDER BY created_at DESC LIMIT 1",
        tid,
      );
      if (shared) return snapshot(shared);
      const prior = user
        ? await one<SnapshotRow>(
            "SELECT s.snapshot FROM sessions s JOIN members m ON m.session_id=s.id WHERE s.template_id=? AND m.user_id=? ORDER BY s.created_at DESC LIMIT 1",
            tid,
            user.id,
          )
        : null;
      if (prior) return snapshot(prior);
      fail(404, "Scene not found.");
    };
    const sessionData = async (sid: string) => {
      // One D1 transaction per ordinary poll. The room revision, selected
      // takes and participant list must describe the same point in time.
      const [room, roster, recordings, selections, chat] = await db.batch([
        memberQuery(sid),
        q(
          "SELECT user_id,name,ready,publish_ok,last_seen FROM members WHERE session_id=? ORDER BY joined_at",
          sid,
        ),
        q(
          "SELECT id,line_id,user_id,media_id,duration,created_at FROM takes WHERE session_id=? ORDER BY created_at",
          sid,
        ),
        q("SELECT line_id,take_id,status FROM line_states WHERE session_id=?", sid),
        q(
          "SELECT id,name,text,created_at FROM (SELECT id,name,text,created_at FROM messages WHERE session_id=? ORDER BY created_at DESC LIMIT 100) ORDER BY created_at",
          sid,
        ),
      ]);
      const s = requireRoom(room.results[0] as SessionRow | undefined);
      const { invite_hash, ...safe } = s;
      void invite_hash;
      return {
        ...safe,
        snapshot: snapshot(s),
        assignments: JSON.parse(s.assignments),
        members: roster.results as Member[],
        takes: recordings.results,
        states: selections.results,
        messages: chat.results,
        server_now: Date.now(),
      };
    };
    const mediaPermission = async (mid: string) => {
      const m = await one<MediaRow>("SELECT * FROM media WHERE id=?", mid);
      if (!m || m.kind.startsWith("pending-")) fail(404, "File not found.");
      if (m.owner_id === user?.id) return m;
      if (
        m.session_id &&
        user &&
        (await one(
          "SELECT 1 FROM members WHERE session_id=? AND user_id=?",
          m.session_id,
          user.id,
        ))
      )
        return m;
      if (m.kind === "take") fail(403, "This file is private.");
      if (m.kind === "render") {
        const shared = await one(
          "SELECT 1 FROM posts WHERE media_id=? AND visibility IN ('public','unlisted') LIMIT 1",
          mid,
        );
        if (!shared) fail(403, "This file is private.");
        return m;
      }
      const target = `/api/media/${mid}`;
      if (
        await one(
          "SELECT 1 FROM templates WHERE visibility IN ('public','unlisted') AND (json_extract(snapshot,'$.video')=? OR json_extract(snapshot,'$.image')=? OR json_extract(snapshot,'$.background')=? OR json_extract(snapshot,'$.reference')=?)",
          target,
          target,
          target,
          target,
        )
      )
        return m;
      if (
        user &&
        (await one(
          "SELECT 1 FROM sessions s JOIN members m ON m.session_id=s.id WHERE m.user_id=? AND (json_extract(s.snapshot,'$.video')=? OR json_extract(s.snapshot,'$.image')=? OR json_extract(s.snapshot,'$.background')=? OR json_extract(s.snapshot,'$.reference')=?)",
          user.id,
          target,
          target,
          target,
          target,
        ))
      )
        return m;
      fail(403, "This file is private.");
    };
    const checkOwnedAsset = async (value: string, kind: string) => {
      if (!value && kind !== "clip") return;
      if (kind === "clip" && catalogAssets.some((s) => s.video === value)) return;
      if (kind === "background" && scenes.some((s) => s.background === value)) return;
      if (kind === "thumb" && catalogAssets.some((s) => s.image === value)) return;
      const match = value.match(/^\/api\/media\/([a-zA-Z0-9-]{10,80})$/);
      if (!match) fail(400, "Choose a file uploaded to DubRoom.");
      const m = await one<MediaRow>(
        "SELECT * FROM media WHERE id=? AND owner_id=?",
        match![1],
        auth().id,
      );
      if (!m || m.kind !== kind)
        fail(403, "You do not own this file, or its type is incorrect.");
      return m;
    };
    const reserve = async (
      kind: MediaKind,
      mime: string,
      size: number,
      duration: number,
      sid: string | null,
      contributors: string[],
      multipart = false,
    ) => {
      const owner = auth().id;
      if (!env.BUCKET) fail(503, "File storage is temporarily unavailable.");
      const allowed =
        kind === "thumb"
          ? ["image/jpeg", "image/png", "image/webp"]
          : ["take", "background", "reference"].includes(kind)
            ? [
                "audio/webm",
                "audio/mp4",
                "audio/mpeg",
                "audio/wav",
                "audio/x-wav",
                "audio/ogg",
              ]
            : ["video/mp4", "video/webm", "video/quicktime"];
      if (!allowed.includes(mime)) fail(400, "Unsupported file format.");
      const limit = fileLimits[kind];
      if (!size || size > limit * MiB) fail(413, `The maximum file size is ${limit} MB.`);
      const mid = uid();
      // Reserve all parts together, atomically with the quota check.
      const reservation = await q(
        `INSERT INTO media(id,owner_id,session_id,kind,mime,bytes,duration,created_at,contributors)
         SELECT ?,?,?,?,?,?,?,?,?
         WHERE (SELECT COALESCE(SUM(bytes),0) FROM media WHERE owner_id=?) <= ?`,
        mid,
        owner,
        sid,
        multipart ? "pending-" + kind : kind,
        mime,
        size,
        duration,
        now,
        JSON.stringify(contributors),
        owner,
        storageBytes - size,
      ).run();
      if (!reservation.meta.changes)
        fail(413, "You have reached the 4 GB storage limit.");
      return mid;
    };
    const pendingFile = async (mid: string) => {
      const row = await one<MediaRow>(
        "SELECT * FROM media WHERE id=? AND owner_id=? AND kind LIKE 'pending-%'",
        mid,
        auth().id,
      );
      if (!row) fail(404, "File not found.");
      if (!env.BUCKET) fail(503, "Storage is unavailable.");
      return row;
    };
    const discardFile = async (mid: string) => {
      await q("DELETE FROM media WHERE id=?", mid).run();
      await env.BUCKET?.delete(mid);
    };
    const storeFile = async (
      formData: FormData,
      kind: MediaKind,
      sid: string | null,
      duration = 0,
      contributors: string[] = [],
    ) => {
      // Multipart uploads are committed through the same endpoint as small
      // files so room membership, revision and approval checks still apply.
      if (formData.has("uploadId")) {
        const mid = z.string().uuid().parse(formData.get("mediaId"));
        const uploadId = z.string().min(1).max(2048).parse(formData.get("uploadId"));
        const file = await pendingFile(mid);
        const parts = formData.getAll("etag").map((tag, index) => ({
          partNumber: index + 1,
          etag: z.string().min(1).max(256).parse(tag),
        }));
        if (
          file.kind !== "pending-" + kind ||
          parts.length !== Math.ceil(file.bytes / partBytes)
        )
          fail(400, "Incomplete upload. Try again.");
        const upload = env.BUCKET!.resumeMultipartUpload(mid, uploadId);
        const object = await upload.complete(parts);
        if (object.size !== file.bytes) {
          await discardFile(mid);
          fail(400, "Incomplete upload. Try again.");
        }
        const committed = await q(
          "UPDATE media SET kind=?,session_id=?,duration=?,contributors=? WHERE id=? AND kind=?",
          kind,
          sid,
          duration,
          JSON.stringify(contributors),
          mid,
          file.kind,
        ).run();
        if (!committed.meta.changes) fail(409, "Incomplete upload. Try again.");
        return mid;
      }
      const file = formData.get("file");
      if (!(file instanceof File)) fail(400, "Choose a file.");
      const mime = file.type.split(";")[0];
      if (!(await matchesContainer(file, mime))) fail(400, "Unsupported file format.");
      const mid = await reserve(kind, mime, file.size, duration, sid, contributors);
      try {
        await env.BUCKET!.put(mid, file.stream(), {
          httpMetadata: { contentType: mime },
        });
      } catch (error) {
        await q("DELETE FROM media WHERE id=?", mid).run();
        throw error;
      }
      return mid;
    };
    if (resource === "upload" && id && request.method === "POST") {
      const owner = auth().id;
      if (id === "start") {
        const { kind, mime, size } = z
          .object({
            kind: z.enum(["clip", "reference", "background", "take", "render"]),
            mime: z.string().max(64),
            size: z.number().int().positive(),
          })
          .parse(await body());
        // Unfinished multipart objects expire in R2. Release abandoned reservations too.
        await q(
          "DELETE FROM media WHERE owner_id=? AND kind LIKE 'pending-%' AND created_at<?",
          owner,
          now - 24 * 3600000,
        ).run();
        const mid = await reserve(kind, mime, size, 0, null, [], true);
        try {
          const upload = await env.BUCKET!.createMultipartUpload(mid, {
            httpMetadata: { contentType: mime },
          });
          return json({ mediaId: mid, uploadId: upload.uploadId }, 201);
        } catch (error) {
          await discardFile(mid);
          throw error;
        }
      }
      const file = await pendingFile(id);
      const f = await form();
      const uploadId = z.string().min(1).max(2048).parse(f.get("uploadId"));
      const upload = env.BUCKET!.resumeMultipartUpload(id, uploadId);
      if (action === "abort") {
        await upload.abort();
        await q("DELETE FROM media WHERE id=? AND kind=?", id, file.kind).run();
        return json({ ok: true });
      }
      if (action !== "part") fail(404, "Action not found.");
      const number = z.coerce
        .number()
        .int()
        .min(1)
        .max(Math.ceil(file.bytes / partBytes))
        .parse(f.get("number"));
      const part = f.get("file");
      if (
        !(part instanceof File) ||
        part.size !== Math.min(partBytes, file.bytes - (number - 1) * partBytes)
      )
        fail(400, "Incomplete upload. Try again.");
      if (number === 1 && !(await matchesContainer(part, file.mime)))
        fail(400, "Unsupported file format.");
      return json(await upload.uploadPart(number, part.stream()));
    }
    if (resource === "bootstrap" && request.method === "GET") {
      const templates = await all<SnapshotRow>(
        `SELECT t.snapshot FROM templates t
         LEFT JOIN saved b ON b.template_id=t.id AND b.user_id=?
         WHERE t.visibility='public' OR t.owner_id=? OR
               (t.visibility='unlisted' AND b.template_id IS NOT NULL)
         ORDER BY (b.template_id IS NOT NULL OR t.owner_id=?) DESC,t.created_at DESC LIMIT 200`,
        user?.id || "",
        user?.id || "",
        user?.id || "",
      );
      const saved = user
        ? await all<{ template_id: string }>(
            "SELECT template_id FROM saved WHERE user_id=?",
            user.id,
          )
        : [];
      const sessions = user
        ? await all(
            "SELECT s.id,s.title,s.template_id,s.phase,s.mode,s.created_at,json_extract(s.snapshot,'$.image') image,(SELECT COUNT(*) FROM line_states l WHERE l.session_id=s.id AND l.status='approved') approved,json_array_length(s.snapshot,'$.lines') total FROM sessions s JOIN members m ON m.session_id=s.id WHERE m.user_id=? ORDER BY s.created_at DESC LIMIT 100",
            user.id,
          )
        : [];
      const catalog = [
        ...scenes.map((scene) => starterScene(scene, locale)),
        ...templates.map(snapshot),
      ];
      const available = new Set(catalog.map((scene) => scene.id));
      return json({
        user,
        scenes: catalog,
        saved: saved.map((s) => s.template_id).filter((id) => available.has(id)),
        sessions,
        ai: !!env.OPENAI_API_KEY,
      });
    }
    if (resource === "profile" && request.method === "POST") {
      const u = auth();
      const { name } = z
        .object({ name: z.string().trim().min(2).max(50) })
        .parse(await body());
      await q("UPDATE profiles SET name=? WHERE id=?", name, u.id).run();
      await q("UPDATE members SET name=? WHERE user_id=?", name, u.id).run();
      return json({ user: { id: u.id, name } });
    }
    if (resource === "saved" && request.method === "POST") {
      const u = auth();
      const b = z
        .object({ id: z.string().max(100), saved: z.boolean() })
        .parse(await body());
      if (b.saved && !(await catalogScene(b.id))) fail(404, "Scene not found.");
      await (
        b.saved
          ? q(
              "INSERT INTO saved(user_id,template_id,created_at) VALUES(?,?,?) ON CONFLICT DO NOTHING",
              u.id,
              b.id,
              now,
            )
          : q("DELETE FROM saved WHERE user_id=? AND template_id=?", u.id, b.id)
      ).run();
      return json({ saved: b.saved });
    }
    if (resource === "media" && id && request.method === "GET") {
      const m = await mediaPermission(id);
      if (!env.BUCKET) fail(503, "Storage is unavailable.");
      const range = request.headers.get("range");
      let offset = 0,
        length = m.bytes;
      let partial = false;
      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (!match)
          return new Response(null, {
            status: 416,
            headers: { "Content-Range": `bytes */${m.bytes}` },
          });
        if (!match[1]) {
          length = Math.min(Number(match[2]), m.bytes);
          offset = m.bytes - length;
        } else {
          offset = Number(match[1]);
          length =
            (match[2] ? Math.min(Number(match[2]), m.bytes - 1) : m.bytes - 1) -
            offset +
            1;
        }
        if (offset >= m.bytes || length <= 0)
          return new Response(null, {
            status: 416,
            headers: { "Content-Range": `bytes */${m.bytes}` },
          });
        partial = true;
      }
      const object = await env.BUCKET!.get(
        id,
        partial ? { range: { offset, length } } : {},
      );
      if (!object) fail(404, "The file is missing.");
      const headers = new Headers({
        "Content-Type": m.mime,
        "Content-Length": String(length),
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      });
      if (partial)
        headers.set("Content-Range", `bytes ${offset}-${offset + length - 1}/${m.bytes}`);
      return new Response(object!.body, {
        status: partial ? 206 : 200,
        headers,
      });
    }
    if (resource === "upload" && request.method === "POST") {
      auth();
      const f = await form();
      const kind = z
        .enum(["clip", "thumb", "background", "reference"])
        .parse(f.get("kind"));
      const duration = z.coerce
        .number()
        .finite()
        .min(0)
        .max(maxSeconds)
        .parse(f.get("duration") || 0);
      const mid = await storeFile(f, kind, null, duration);
      return json({ id: mid, url: `/api/media/${mid}` }, 201);
    }
    if (resource === "templates" && id && !action && request.method === "GET") {
      const scene = await catalogScene(id);
      if (!scene) fail(404, "Scene not found.");
      return json(scene);
    }
    const writeTemplate = async (scene: Scene, expectedVersion: number) => {
      const owner = auth().id;
      const serialized = JSON.stringify(scene);
      // Saving and removing a public link both advance the version. An editor
      // opened before a privacy change cannot accidentally republish it.
      const [saved] = await db.batch([
        expectedVersion
          ? q(
              `UPDATE templates SET title=?,visibility=?,version=?,snapshot=?
               WHERE id=? AND owner_id=? AND version=?`,
              scene.title,
              scene.visibility,
              scene.version,
              serialized,
              scene.id,
              owner,
              expectedVersion,
            )
          : q(
              `INSERT INTO templates(id,owner_id,title,visibility,version,snapshot,created_at)
               VALUES(?,?,?,?,?,?,?)`,
              scene.id,
              owner,
              scene.title,
              scene.visibility,
              scene.version,
              serialized,
              now,
            ),
        q(
          `INSERT INTO template_versions(template_id,version,snapshot,created_at)
           SELECT id,version,snapshot,? FROM templates WHERE id=? AND version=?
           ON CONFLICT(template_id,version) DO NOTHING`,
          now,
          scene.id,
          scene.version,
        ),
      ]);
      if (!saved.meta.changes)
        fail(409, "This template has changed. Reload it before saving.");
    };
    if (resource === "templates" && !id && request.method === "POST") {
      const u = auth();
      const b = resolveCatalogAssets(sceneSchema.parse(await body()));
      const clip = await checkOwnedAsset(b.video, "clip");
      if (clip?.duration && b.offset + b.duration > clip.duration + 0.01)
        fail(400, "Check the character and timing for each line.");
      await checkOwnedAsset(b.image, "thumb");
      if (b.reference) await checkOwnedAsset(b.reference, "reference");
      if (b.background) await checkOwnedAsset(b.background, "background");
      const bundled = catalogAssets.find((scene) => scene.video === b.video);
      if (b.background?.startsWith("/scenes/") && bundled?.background !== b.background)
        fail(400, "Choose a file uploaded to DubRoom.");
      if (bundled && b.offset + b.duration > bundled.duration + 0.01)
        fail(400, "Check the character and timing for each line.");
      let existing = b.id
        ? await one<TemplateRow>("SELECT * FROM templates WHERE id=?", b.id)
        : null;
      if (existing && existing.owner_id !== u.id) existing = null;
      if (existing && b.version !== existing.version)
        fail(409, "This template has changed. Reload it before saving.");
      const tid = existing ? existing.id : uid();
      const version = existing ? existing.version + 1 : 1;
      const result = {
        ...b,
        id: tid,
        version,
        owner: u.id,
        author: u.name,
        source: bundled?.source ?? "",
        license: bundled?.license ?? b.license,
        visibility: b.visibility || "private",
      };
      await writeTemplate(result, existing?.version ?? 0);
      return json({ scene: result }, 201);
    }
    if (resource === "templates" && id && request.method === "DELETE") {
      const u = auth();
      const t = await one<TemplateRow>(
        "SELECT * FROM templates WHERE id=? AND owner_id=?",
        id,
        u.id,
      );
      if (!t) fail(403, "This template is unavailable.");
      if (t.visibility !== "private")
        await writeTemplate(
          { ...snapshot(t), visibility: "private", version: t.version + 1 },
          t.version,
        );
      return json({ ok: true });
    }
    if (resource === "sessions" && !id && request.method === "POST") {
      const u = auth();
      const b = z
        .object({
          templateId: z.string().max(100),
          locale: z.enum(["en", "uk"]).optional(),
          postId: z.string().uuid().optional(),
          solo: z.boolean().optional(),
          mode: z.enum(["studio", "improv", "live", "blind"]).optional(),
        })
        .parse(await body());
      const sharedPost = b.postId
        ? await one<SnapshotRow>(
            "SELECT snapshot FROM posts WHERE id=? AND (visibility IN ('public','unlisted') OR user_id=?)",
            b.postId,
            u.id,
          )
        : null;
      if (b.postId && !sharedPost) fail(404, "This dub is unavailable.");
      const s = sharedPost
        ? snapshot(sharedPost)
        : await sceneById(b.templateId, b.locale);
      const sid = uid();
      const invite = uid() + uid();
      const assignments = b.solo
        ? Object.fromEntries(s.lines.map((l) => [l.id, u.id]))
        : {};
      await db!.batch([
        q(
          "INSERT INTO sessions(id,host_id,template_id,title,snapshot,phase,mode,invite_hash,assignments,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
          sid,
          u.id,
          s.id,
          s.title,
          JSON.stringify(s),
          b.solo ? "studio" : "lobby",
          b.mode || "studio",
          await hash(invite),
          JSON.stringify(assignments),
          now,
        ),
        q(
          "INSERT INTO members(session_id,user_id,name,ready,publish_ok,joined_at,last_seen) VALUES(?,?,?,?,?,?,?)",
          sid,
          u.id,
          u.name,
          b.solo ? 1 : 0,
          b.solo ? 1 : 0,
          now,
          now,
        ),
      ]);
      return json({ id: sid, invite, session: await sessionData(sid) }, 201);
    }
    if (resource === "sessions" && id) {
      if (request.method !== "GET" && request.method !== "POST")
        fail(405, "Action not found.");
      if (action === "join" && request.method === "POST") {
        const u = auth();
        const b = z.object({ invite: z.string().max(100) }).parse(await body());
        const s = await one<SessionRow>("SELECT * FROM sessions WHERE id=?", id);
        if (!s) fail(404, "Room not found.");
        const existing = await one(
          "SELECT 1 FROM members WHERE session_id=? AND user_id=?",
          id,
          u.id,
        );
        if (!existing) {
          if (s!.locked) fail(403, "The host has closed this room to new participants.");
          if (s!.invite_hash !== (await hash(b.invite)))
            fail(403, "This invitation is invalid. Ask for a new link.");
          // Recheck the invitation, lock and capacity at insertion time. Two
          // tabs joining as the same guest are also a normal retry.
          const joined = await q(
            `INSERT INTO members(session_id,user_id,name,joined_at,last_seen)
             SELECT id,?,?,?,? FROM sessions
             WHERE id=? AND locked=0 AND invite_hash=?
               AND (SELECT COUNT(*) FROM members WHERE session_id=?) < 8
             ON CONFLICT(session_id,user_id) DO NOTHING`,
            u.id,
            u.name,
            now,
            now,
            id,
            s.invite_hash,
            id,
          ).run();
          if (!joined.meta.changes) {
            const state = await one<{ admitted: number; n: number }>(
              "SELECT COALESCE(MAX(user_id=?),0) admitted,COUNT(*) n FROM members WHERE session_id=?",
              u.id,
              id,
            );
            if (!state?.admitted) {
              if (state?.n === 8) fail(409, "This room already has 8 participants.");
              fail(403, "This invitation is invalid. Ask for a new link.");
            }
          }
        }
        return json(await sessionData(id));
      }
      const u = auth();
      if (request.method === "GET") {
        if (action) fail(404, "Action not found.");
        const data = await sessionData(id);
        const me = data.members.find((m) => m.user_id === u.id)!;
        if (me.last_seen < now - 10000) {
          await q(
            "UPDATE members SET last_seen=? WHERE session_id=? AND user_id=? AND last_seen<?",
            now,
            id,
            u.id,
            now - 10000,
          ).run();
          me.last_seen = now;
        }
        const oldHost = data.members.find((m) => m.user_id === data.host_id);
        if (!oldHost || oldHost.last_seen < now - 60000) {
          await q(
            `UPDATE sessions SET host_id=(
               SELECT user_id FROM members WHERE session_id=? AND last_seen>? ORDER BY joined_at LIMIT 1
             ),revision=revision+1
             WHERE id=? AND host_id=?
               AND EXISTS(SELECT 1 FROM members WHERE session_id=? AND user_id=? AND last_seen>?)
               AND NOT EXISTS(SELECT 1 FROM members WHERE session_id=? AND user_id=? AND last_seen>?)`,
            id,
            now - 30000,
            id,
            data.host_id,
            id,
            u.id,
            now - 30000,
            id,
            data.host_id,
            now - 60000,
          ).run();
          return json(await sessionData(id));
        }
        return json({ ...data, server_now: Date.now() });
      }
      const s = await member(id);
      const scene = snapshot(s);
      if (action === "invite") {
        host(s);
        const invite = uid() + uid();
        const rotated = await q(
          "UPDATE sessions SET invite_hash=? WHERE id=? AND host_id=?",
          await hash(invite),
          id,
          u.id,
        ).run();
        if (!rotated.meta.changes) fail(409, "The room has changed. Try again.");
        return json({ invite });
      }
      if (action === "ready") {
        const b = z
          .object({
            ready: z.boolean().optional(),
            publish_ok: z.boolean().optional(),
          })
          .parse(await body());
        const updates = [
          q(
            `UPDATE members SET ready=COALESCE(?,ready),
               publish_ok=COALESCE(?,publish_ok),last_seen=?
             WHERE session_id=? AND user_id=?`,
            b.ready === undefined ? null : +b.ready,
            b.publish_ok === undefined ? null : +b.publish_ok,
            now,
            id,
            u.id,
          ),
        ];
        // A participant can withdraw consent after publication. Only hide
        // renders containing their voice, including any copies shared by URL.
        if (b.publish_ok === false)
          updates.push(
            q(
              `UPDATE posts SET visibility='private'
             WHERE session_id=? AND visibility IN ('public','unlisted')
               AND EXISTS (SELECT 1 FROM media f,json_each(f.contributors) c
                           WHERE f.id=posts.media_id AND c.value=?)`,
              id,
              u.id,
            ),
          );
        await db.batch(updates);
        return json({ ok: true });
      }
      if (action === "chat") {
        const { text } = z.object({ text: shortText }).parse(await body());
        const recent = await one<CountRow>(
          "SELECT COUNT(*) n FROM messages WHERE session_id=? AND user_id=? AND created_at>?",
          id,
          u.id,
          now - 10000,
        );
        if (recent!.n >= 8)
          fail(429, "Wait a few seconds before sending another message.");
        await q(
          "INSERT INTO messages(id,session_id,user_id,name,text,created_at) VALUES(?,?,?,?,?,?)",
          uid(),
          id,
          u.id,
          u.name,
          text,
          now,
        ).run();
        return json({ ok: true });
      }
      if (action === "control") {
        host(s);
        const b = z
          .object({
            revision: z.number().int(),
            kind: z.enum([
              "assign",
              "shuffle",
              "start",
              "lobby",
              "mode",
              "lock",
              "kick",
              "premiere",
              "play",
            ]),
            assignments: z.record(z.string()).optional(),
            phrases: z.boolean().optional(),
            mode: z.enum(["studio", "improv", "live", "blind"]).optional(),
            locked: z.boolean().optional(),
            userId: z.string().optional(),
          })
          .parse(await body());
        if (s.revision !== b.revision) fail(409, "The room has changed. Try again.");
        const people = await all<typeof members.$inferSelect>(
          "SELECT * FROM members WHERE session_id=?",
          id,
        );
        let assignments = JSON.parse(s.assignments);
        let phase = s.phase;
        let mode = s.mode;
        let locked = s.locked;
        let playAt = s.play_at;
        if (b.kind === "shuffle")
          assignments = fairAssign(
            scene,
            people.map((p) => p.user_id),
            !!b.phrases,
          );
        if (b.kind === "assign") {
          assignments = b.assignments || {};
          if (
            Object.keys(assignments).some((k) => !scene.lines.some((l) => l.id === k)) ||
            Object.values(assignments).some((v) => !people.some((p) => p.user_id === v))
          )
            fail(400, "Invalid role assignments.");
        }
        if (b.kind === "start") {
          if (
            scene.lines.some(
              (l) =>
                !Object.hasOwn(assignments, l.id) ||
                !people.some((p) => p.user_id === assignments[l.id]),
            )
          )
            fail(400, "Assign all the lines first.");
          if (people.some((p) => !p.ready)) fail(400, "Wait for everyone to be ready.");
          phase = "studio";
          playAt = mode === "live" || mode === "blind" ? now + 5000 : null;
        }
        if (b.kind === "lobby") {
          phase = "lobby";
          playAt = null;
        }
        if (b.kind === "mode") mode = b.mode || "studio";
        if (b.kind === "lock") locked = +!!b.locked;
        if (b.kind === "premiere") {
          if (!s.render_id) fail(400, "Export the final video first.");
          phase = "premiere";
          playAt = null;
        }
        if (b.kind === "play") {
          if (s.phase !== "premiere" && mode !== "live" && mode !== "blind")
            fail(400, "A synchronized start is unavailable in this mode.");
          playAt = now + 5000;
        }
        if (b.kind === "kick") {
          if (
            !b.userId ||
            b.userId === u.id ||
            !people.some((p) => p.user_id === b.userId)
          )
            fail(400, "This participant cannot be removed.");
          assignments = Object.fromEntries(
            Object.entries(assignments).filter(([, v]) => v !== b.userId),
          );
        }
        const replacement = b.kind === "kick" ? await hash(uid() + uid()) : null;
        const changes = [
          q(
            `UPDATE sessions SET assignments=?,phase=?,mode=?,locked=?,play_at=?,
             invite_hash=COALESCE(?,invite_hash),revision=revision+1
           WHERE id=? AND revision=? AND host_id=?
             AND (? != 'start' OR NOT EXISTS (
               SELECT 1 FROM members WHERE session_id=sessions.id AND ready=0
             ))`,
            JSON.stringify(assignments),
            phase,
            mode,
            locked,
            playAt,
            replacement,
            id,
            b.revision,
            u.id,
            b.kind,
          ),
        ];
        // The fresh hash is installed only by the successful revision check.
        // Removing the member and invalidating their old link are atomic.
        if (replacement)
          changes.push(
            q(
              `DELETE FROM members WHERE session_id=? AND user_id=?
             AND EXISTS (SELECT 1 FROM sessions WHERE id=? AND invite_hash=?)`,
              id,
              b.userId,
              id,
              replacement,
            ),
          );
        const [result] = await db.batch(changes);
        if (!result.meta.changes) fail(409, "The room has changed. Try again.");
        return json(await sessionData(id));
      }
      if (action === "takes") {
        const f = await form();
        const lineId = z.string().max(80).parse(f.get("lineId"));
        const takeId = z.string().uuid().parse(f.get("id"));
        const duration = z.coerce
          .number()
          .finite()
          .min(0.1)
          .max(maxSeconds + 2)
          .parse(f.get("duration"));
        const line = scene.lines.find((l) => l.id === lineId);
        if (!line) fail(400, "Line not found.");
        const alreadySaved = async () => {
          const previous = await one<{
            line_id: string;
            user_id: string;
            session_id: string;
          }>("SELECT line_id,user_id,session_id FROM takes WHERE id=?", takeId);
          if (!previous) return false;
          if (
            previous.session_id !== id ||
            previous.user_id !== u.id ||
            previous.line_id !== lineId
          )
            fail(409, "This take belongs to a different line.");
          return true;
        };
        // A lost response can be retried even after the host starts a premiere.
        if (await alreadySaved()) return json({ ok: true, id: takeId });
        if (s.phase !== "studio") fail(409, "The room has changed. Try again.");
        if (JSON.parse(s.assignments)[lineId] !== u.id)
          fail(403, "This line is assigned to another participant.");
        if (duration > line!.end - line!.start + 2)
          fail(400, "The take is longer than the line.");
        // The per-user storage quota bounds uploads without leaving a line
        // permanently unrecordable after an arbitrary number of attempts.
        const mid = await storeFile(f, "take", id, duration);
        try {
          const committed = await db!.batch([
            q(
              `INSERT INTO takes(id,session_id,line_id,user_id,media_id,duration,created_at)
               SELECT ?,?,?,?,?,?,? WHERE EXISTS(
                 SELECT 1 FROM sessions s JOIN members m ON m.session_id=s.id
                 WHERE s.id=? AND s.phase='studio' AND m.user_id=? AND json_extract(s.assignments,?)=?
               ) ON CONFLICT(id) DO NOTHING`,
              takeId,
              id,
              lineId,
              u.id,
              mid,
              duration,
              now,
              id,
              u.id,
              '$."' + lineId + '"',
              u.id,
            ),
            q(
              "INSERT INTO line_states(session_id,line_id,take_id,status) SELECT session_id,line_id,id,'recorded' FROM takes WHERE id=? AND media_id=? ON CONFLICT(session_id,line_id) DO UPDATE SET take_id=excluded.take_id,status=excluded.status",
              takeId,
              mid,
            ),
            q(
              "UPDATE sessions SET take_revision=take_revision+1,render_id=NULL WHERE id=? AND EXISTS(SELECT 1 FROM takes WHERE id=? AND media_id=?)",
              id,
              takeId,
              mid,
            ),
          ]);
          if (!committed[0].meta.changes)
            fail(
              409,
              "The role changed during recording. Your take is saved on this device.",
            );
        } catch (e) {
          await discardFile(mid);
          if (await alreadySaved()) return json({ ok: true, id: takeId });
          throw e;
        }
        return json({ ok: true, id: takeId }, 201);
      }
      if (action === "line") {
        if (s.phase !== "studio") fail(409, "The room has changed. Try again.");
        const b = z
          .object({
            lineId: z.string().max(80),
            takeId: z.string().uuid(),
            status: z.enum(["recorded", "approved", "retake"]),
          })
          .parse(await body());
        if (s.host_id !== u.id && JSON.parse(s.assignments)[b.lineId] !== u.id)
          fail(403, "Only the performer or host can select a take.");
        if (
          !(await one(
            "SELECT 1 FROM takes WHERE id=? AND session_id=? AND line_id=?",
            b.takeId,
            id,
            b.lineId,
          ))
        )
          fail(400, "This take belongs to a different line.");
        // Guard both statements against a concurrent role change or export.
        const [selection] = await db.batch([
          q(
            `INSERT INTO line_states(session_id,line_id,take_id,status)
             SELECT id,?,?,? FROM sessions WHERE id=? AND revision=? AND phase='studio'
             ON CONFLICT(session_id,line_id) DO UPDATE SET take_id=excluded.take_id,status=excluded.status`,
            b.lineId,
            b.takeId,
            b.status,
            id,
            s.revision,
          ),
          q(
            "UPDATE sessions SET take_revision=take_revision+1,render_id=NULL WHERE id=? AND revision=? AND phase='studio'",
            id,
            s.revision,
          ),
        ]);
        if (!selection.meta.changes) fail(409, "The room has changed. Try again.");
        return json({ ok: true });
      }
      if (action === "render") {
        host(s);
        if (s.phase !== "studio") fail(409, "The room has changed. Try again.");
        const f = await form();
        const revision = z
          .string()
          .regex(/^\d+$/)
          .transform(Number)
          .parse(f.get("revision"));
        if (revision !== s.take_revision)
          fail(409, "The takes changed during export. Export the video again.");
        const count = await one<CountRow>(
          "SELECT COUNT(*) n FROM line_states WHERE session_id=? AND status='approved'",
          id,
        );
        if (count!.n !== scene.lines.length)
          fail(400, "Confirm the final take for every line.");
        const contributors = (
          await all<{ user_id: string }>(
            "SELECT DISTINCT t.user_id FROM takes t JOIN line_states l ON l.take_id=t.id WHERE l.session_id=?",
            id,
          )
        ).map((t) => t.user_id);
        const mid = await storeFile(f, "render", id, scene.duration, contributors);
        try {
          const result = await q(
            "UPDATE sessions SET render_id=?,phase='premiere',play_at=NULL,revision=revision+1 WHERE id=? AND take_revision=? AND host_id=? AND phase='studio'",
            mid,
            id,
            revision,
            u.id,
          ).run();
          if (!result.meta.changes)
            fail(409, "The takes or the host changed. Export the video again.");
        } catch (e) {
          await discardFile(mid);
          throw e;
        }
        return json({ mediaId: mid });
      }
      if (action === "publish") {
        host(s);
        const b = z
          .object({
            visibility: z.enum(["private", "unlisted", "public"]),
            title: z.string().trim().min(2).max(100),
          })
          .parse(await body());
        if (!s.render_id) fail(400, "Export the video first.");
        const pid = uid();
        // Check the actual contributors of this immutable render in the same
        // statement as publication. Missing members do not imply consent.
        const published = await q(
          `INSERT INTO posts(id,session_id,user_id,name,title,snapshot,media_id,visibility,created_at)
           SELECT ?,s.id,s.host_id,?,?,s.snapshot,f.id,?,?
           FROM sessions s JOIN media f ON f.id=s.render_id AND f.session_id=s.id
           WHERE s.id=? AND s.host_id=? AND f.id=? AND s.phase='premiere'
             AND (?='private' OR (json_array_length(f.contributors)>0 AND NOT EXISTS (
               SELECT 1 FROM json_each(f.contributors) c
               LEFT JOIN members m ON m.user_id=c.value AND m.session_id=s.id
               WHERE COALESCE(m.publish_ok,0)=0
             )))`,
          pid,
          u.name,
          b.title,
          b.visibility,
          now,
          id,
          u.id,
          s.render_id,
          b.visibility,
        ).run();
        if (!published.meta.changes) {
          const current = await member(id);
          if (
            current.phase !== "premiere" ||
            current.host_id !== u.id ||
            current.render_id !== s.render_id
          )
            fail(409, "The room has changed. Try again.");
          fail(400, "Everyone in the room must agree to publication.");
        }
        return json({ id: pid });
      }
    }
    if (resource === "feed" && request.method === "GET") {
      const mine = url.searchParams.get("mine") === "1";
      if (mine) auth();
      const rows = await all<PostRow>(
        `SELECT p.*,(SELECT COUNT(*) FROM reactions r WHERE r.post_id=p.id) likes,
           EXISTS(SELECT 1 FROM reactions r WHERE r.post_id=p.id AND r.user_id=?) liked
         FROM posts p WHERE p.user_id=? OR (?=0 AND p.visibility='public')
         ORDER BY p.created_at DESC LIMIT 100`,
        user?.id || "",
        user?.id || "",
        +mine,
      );
      return json(rows.map((p) => ({ ...p, snapshot: snapshot(p) })));
    }
    if (resource === "posts" && id) {
      const p = await one<PostRow>(
        `SELECT p.*,(SELECT COUNT(*) FROM reactions r WHERE r.post_id=p.id) likes,
           EXISTS(SELECT 1 FROM reactions r WHERE r.post_id=p.id AND r.user_id=?) liked
         FROM posts p WHERE p.id=?`,
        user?.id || "",
        id,
      );
      if (
        !p ||
        !(
          p.visibility === "public" ||
          p.visibility === "unlisted" ||
          p.user_id === user?.id
        )
      )
        fail(404, "This dub is unavailable.");
      if (request.method === "GET")
        return json({
          ...p,
          snapshot: snapshot(p),
          comments: await all(
            "SELECT * FROM (SELECT id,name,text,created_at FROM comments WHERE post_id=? ORDER BY created_at DESC LIMIT 100) ORDER BY created_at",
            id,
          ),
        });
      const u = auth();
      if (action === "like" && request.method === "POST") {
        const b = z.object({ liked: z.boolean() }).parse(await body());
        await (
          b.liked
            ? q(
                "INSERT INTO reactions(post_id,user_id) VALUES(?,?) ON CONFLICT DO NOTHING",
                id,
                u.id,
              )
            : q("DELETE FROM reactions WHERE post_id=? AND user_id=?", id, u.id)
        ).run();
        return json({ ok: true });
      }
      if (action === "comment" && request.method === "POST") {
        const b = z.object({ text: shortText }).parse(await body());
        await q(
          "INSERT INTO comments(id,post_id,user_id,name,text,created_at) VALUES(?,?,?,?,?,?)",
          uid(),
          id,
          u.id,
          u.name,
          b.text,
          now,
        ).run();
        return json({ ok: true });
      }
      if (!action && request.method === "DELETE") {
        if (p!.user_id !== u.id) fail(403, "This dub belongs to someone else.");
        await q("UPDATE posts SET visibility='private' WHERE id=?", id).run();
        return json({ ok: true });
      }
    }
    if (resource === "report" && request.method === "POST") {
      const u = auth();
      const b = z
        .object({
          targetId: z.string().min(1).max(100),
          reason: z.string().trim().min(10).max(2000),
        })
        .parse(await body());
      await q(
        "INSERT INTO reports(id,user_id,target_id,reason,created_at) VALUES(?,?,?,?,?)",
        uid(),
        u.id,
        b.targetId,
        b.reason,
        now,
      ).run();
      return json({ ok: true });
    }
    if (resource === "transcribe" && request.method === "POST") {
      const u = auth();
      if (!env.OPENAI_API_KEY)
        fail(
          503,
          "Automatic transcription has not been connected. Add lines manually or import an SRT file.",
        );
      const { mediaId } = z.object({ mediaId: z.string().uuid() }).parse(await body());
      const media = await one<MediaRow>(
        "SELECT * FROM media WHERE id=? AND owner_id=? AND kind='clip'",
        mediaId,
        u.id,
      );
      if (!media) fail(403, "This clip is unavailable.");
      if (media.bytes > 25 * MiB)
        fail(413, "For clips over 25 MB, import subtitles instead.");
      const cached = await one<typeof processing.$inferSelect>(
        "SELECT * FROM processing WHERE media_id=?",
        mediaId,
      );
      if (cached?.status === "done" && cached.result)
        return json(JSON.parse(cached.result));
      const claim = await q(
        "INSERT INTO processing(media_id,status,updated_at) VALUES(?,'running',?) ON CONFLICT(media_id) DO UPDATE SET status='running',updated_at=excluded.updated_at WHERE processing.status='failed' OR processing.updated_at<?",
        mediaId,
        now,
        now - 600000,
      ).run();
      if (!claim.meta.changes)
        fail(409, "This clip is being processed. Try again in a minute.");
      try {
        const object = await env.BUCKET!.get(mediaId);
        if (!object) fail(404, "The video is missing.");
        const f = new FormData();
        f.append(
          "file",
          new File(
            [await object!.arrayBuffer()],
            media.mime === "video/webm" ? "clip.webm" : "clip.mp4",
            { type: media.mime },
          ),
        );
        f.append("model", "whisper-1");
        f.append("response_format", "verbose_json");
        f.append("timestamp_granularities[]", "segment");
        const r = await fetch("https://api.openai.com/v1/audio/transcriptions", {
          method: "POST",
          headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}` },
          body: f,
          signal: AbortSignal.timeout(120000),
        });
        if (!r.ok)
          fail(502, "Transcription failed. Check the file format or try again later.");
        const result = z
          .object({
            language: z.string().optional(),
            segments: z
              .array(
                z.object({
                  start: z.number().finite(),
                  end: z.number().finite(),
                  text: z.string().trim(),
                }),
              )
              .default([]),
          })
          .safeParse(await r.json());
        if (!result.success)
          fail(502, "Transcription failed. Check the file format or try again later.");
        const output = {
          language: result.data.language,
          characters: [{ id: "speaker1", name: "Speaker 1", color: "#a78bfa" }],
          lines: result.data.segments
            .filter((s) => s.end > s.start && s.start >= 0 && s.text)
            .map((s, i) => ({
              id: `ai-${i}`,
              characterId: "speaker1",
              text: s.text,
              start: s.start,
              end: s.end,
            })),
        };
        await q(
          "UPDATE processing SET status='done',result=?,updated_at=? WHERE media_id=?",
          JSON.stringify(output),
          Date.now(),
          mediaId,
        ).run();
        return json(output);
      } catch (e) {
        await q(
          "UPDATE processing SET status='failed',updated_at=? WHERE media_id=?",
          Date.now(),
          mediaId,
        ).run();
        throw e;
      }
    }
    fail(404, "Action not found.");
  } catch (error) {
    if (error instanceof URIError)
      return json({ error: "The data format is invalid." }, 400);
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    if (error instanceof z.ZodError)
      return json(
        {
          error: error.issues
            .map((e) => e.message)
            .join(" ")
            .slice(0, 300),
        },
        400,
      );
    console.error(
      "DubRoom API:",
      error instanceof Error ? error.message : "Unexpected error",
    );
    return json(
      {
        error: "Could not save your changes. Your edits are still on screen. Try again.",
      },
      503,
    );
  }
}
