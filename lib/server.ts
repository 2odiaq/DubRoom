import { z } from "zod";
import { scenes } from "./scenes";
import { fairAssign, sceneSchema } from "./domain";
import type { Scene, User } from "./types";
type Runtime = { DB?: D1Database; BUCKET?: R2Bucket; OPENAI_API_KEY?: string };
type Row = Record<string, any>;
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
export async function handleApi(
  request: Request,
  identity: User | null,
  env: Runtime,
): Promise<Response> {
  try {
    const url = new URL(request.url);
    const path = url.pathname
      .replace(/^\/api\//, "")
      .split("/")
      .map(decodeURIComponent);
    const [resource, id, action] = path;
    if (request.method !== "GET") {
      const origin = request.headers.get("origin");
      if (origin && origin !== url.origin)
        fail(403, "Запит має походити з DubRoom.");
      if (Number(request.headers.get("content-length") || 0) > 26 * 1024 * 1024)
        fail(413, "Файл завеликий. Максимум 25 МБ.");
    }
    const db = env.DB;
    if (!db) fail(503, "Сховище тимчасово недоступне. Спробуй пізніше.");
    const q = (sql: string, ...args: any[]) => db!.prepare(sql).bind(...args);
    const one = async (sql: string, ...args: any[]) =>
      await q(sql, ...args).first<Row>();
    const all = async (sql: string, ...args: any[]) =>
      (await q(sql, ...args).all<Row>()).results;
    const now = Date.now();
    let user = identity;
    if (user) {
      await q(
        "INSERT INTO profiles(id,name,created_at) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING",
        user.id,
        user.name.slice(0, 50),
        now,
      ).run();
      const profile = await one(
        "SELECT name FROM profiles WHERE id=?",
        user.id,
      );
      user = { ...user, name: profile!.name };
    }
    const auth = () =>
      user || fail(401, "Увійди, щоб зберігати сцени й записувати озвучення.");
    const body = async () => {
      const reader = request.body?.getReader();
      if (!reader) fail(400, "Дані відсутні.");
      let bytes = 0;
      const chunks: Uint8Array[] = [];
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 256000) {
          await reader.cancel();
          fail(413, "Забагато даних.");
        }
        chunks.push(value);
      }
      try {
        return JSON.parse(await new Blob(chunks as BlobPart[]).text());
      } catch {
        return fail(400, "Некоректний формат даних.");
      }
    };
    const form = async () => {
      // Count bytes even for chunked requests before parsing multipart data.
      const reader = request.body?.getReader();
      if (!reader) fail(400, "Додай файл.");
      let bytes = 0;
      const chunks: Uint8Array[] = [];
      while (true) {
        const { value, done } = await reader!.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 26 * 1024 * 1024) {
          await reader!.cancel();
          fail(413, "Файл завеликий. Максимум 25 МБ.");
        }
        chunks.push(value);
      }
      return new Response(new Blob(chunks as BlobPart[]), {
        headers: { "content-type": request.headers.get("content-type") || "" },
      }).formData();
    };
    const member = async (sid: string) => {
      const u = auth();
      const s = await one(
        "SELECT s.* FROM sessions s JOIN members m ON m.session_id=s.id WHERE s.id=? AND m.user_id=?",
        sid,
        u.id,
      );
      if (!s)
        fail(
          403,
          "Кімната недоступна. Скористайся запрошенням від її ведучого.",
        );
      return s!;
    };
    const host = (s: Row) => {
      if (s.host_id !== auth().id)
        fail(403, "Ця дія доступна ведучому кімнати.");
    };
    const sceneById = async (tid: string) => {
      const built = scenes.find((s) => s.id === tid);
      if (built) return built;
      const s = await one(
        "SELECT * FROM templates WHERE id=? AND (visibility IN ('public','unlisted') OR owner_id=?)",
        tid,
        user?.id || "",
      );
      if (!s) {
        const shared = await one(
          "SELECT snapshot FROM posts WHERE json_extract(snapshot,'$.id')=? AND visibility='public' ORDER BY created_at DESC LIMIT 1",
          tid,
        );
        if (shared) return JSON.parse(shared.snapshot) as Scene;
        const prior = user
          ? await one(
              "SELECT s.snapshot FROM sessions s JOIN members m ON m.session_id=s.id WHERE s.template_id=? AND m.user_id=? ORDER BY s.created_at DESC LIMIT 1",
              tid,
              user.id,
            )
          : null;
        if (prior) return JSON.parse(prior.snapshot) as Scene;
        fail(404, "Сцену не знайдено.");
      }
      return JSON.parse(s.snapshot) as Scene;
    };
    const snapshot = (s: Row) => JSON.parse(s.snapshot) as Scene;
    const sessionData = async (s: Row) => {
      const [members, takes, states, messages] = await Promise.all([
        all(
          "SELECT user_id,name,ready,publish_ok,last_seen FROM members WHERE session_id=? ORDER BY joined_at",
          s.id,
        ),
        all(
          "SELECT id,line_id,user_id,media_id,duration,created_at FROM takes WHERE session_id=? ORDER BY created_at",
          s.id,
        ),
        all(
          "SELECT line_id,take_id,status FROM line_states WHERE session_id=?",
          s.id,
        ),
        all(
          "SELECT id,name,text,created_at FROM (SELECT id,name,text,created_at FROM messages WHERE session_id=? ORDER BY created_at DESC LIMIT 100) ORDER BY created_at",
          s.id,
        ),
      ]);
      const { invite_hash, ...safe } = s;
      void invite_hash;
      return {
        ...safe,
        snapshot: snapshot(s),
        assignments: JSON.parse(s.assignments),
        members,
        takes,
        states,
        messages,
        server_now: Date.now(),
      };
    };
    const mediaPermission = async (mid: string) => {
      const m = await one("SELECT * FROM media WHERE id=?", mid);
      if (!m) fail(404, "Файл не знайдено.");
      if (m!.owner_id === user?.id) return m!;
      if (
        m!.session_id &&
        user &&
        (await one(
          "SELECT 1 FROM members WHERE session_id=? AND user_id=?",
          m!.session_id,
          user.id,
        ))
      )
        return m!;
      if (
        await one(
          "SELECT 1 FROM posts WHERE media_id=? AND visibility IN ('public','unlisted')",
          mid,
        )
      )
        return m!;
      const target = `/api/media/${mid}`;
      if (
        await one(
          "SELECT 1 FROM templates WHERE visibility IN ('public','unlisted') AND (json_extract(snapshot,'$.video')=? OR json_extract(snapshot,'$.image')=? OR json_extract(snapshot,'$.background')=?)",
          target,
          target,
          target,
        )
      )
        return m!;
      if (
        user &&
        (await one(
          "SELECT 1 FROM sessions s JOIN members m ON m.session_id=s.id WHERE m.user_id=? AND (json_extract(s.snapshot,'$.video')=? OR json_extract(s.snapshot,'$.image')=? OR json_extract(s.snapshot,'$.background')=?)",
          user.id,
          target,
          target,
          target,
        ))
      )
        return m!;
      fail(403, "Цей файл приватний.");
    };
    const checkOwnedAsset = async (value: string, kind: string) => {
      if (!value && kind !== "clip") return;
      if (scenes.some((s) => s.video === value || s.image === value)) return;
      const match = value.match(/^\/api\/media\/([a-zA-Z0-9-]{10,80})$/);
      if (!match) fail(400, "Використай завантажений у DubRoom файл.");
      const m = await one(
        "SELECT * FROM media WHERE id=? AND owner_id=?",
        match![1],
        auth().id,
      );
      if (!m || m.kind !== kind)
        fail(403, "Файл не належить тобі або має інший тип.");
    };
    const storeFile = async (
      file: File,
      kind: string,
      sid: string | null,
      duration = 0,
      fixedId?: string,
      contributors: string[] = [],
    ) => {
      const u = auth();
      if (!env.BUCKET) fail(503, "Сховище файлів тимчасово недоступне.");
      const mime = file.type.split(";")[0];
      const allowed =
        kind === "thumb"
          ? ["image/jpeg", "image/png", "image/webp"]
          : kind === "take" || kind === "background"
            ? [
                "audio/webm",
                "audio/mp4",
                "audio/mpeg",
                "audio/wav",
                "audio/x-wav",
                "audio/ogg",
              ]
            : ["video/mp4", "video/webm", "video/quicktime"];
      if (!allowed.includes(mime)) fail(400, "Непідтримуваний формат файлу.");
      const limit = kind === "thumb" ? 3 : kind === "take" ? 10 : 25;
      if (!file.size || file.size > limit * 1024 * 1024)
        fail(413, `Максимальний розмір: ${limit} МБ.`);
      const total = await one(
        "SELECT COALESCE(SUM(bytes),0) total FROM media WHERE owner_id=?",
        u.id,
      );
      if (total!.total + file.size > 500 * 1024 * 1024)
        fail(413, "Досягнуто ліміту сховища: 500 МБ.");
      const mid = fixedId || uid();
      await env.BUCKET!.put(mid, file.stream(), {
        httpMetadata: { contentType: mime },
      });
      try {
        await q(
          "INSERT INTO media(id,owner_id,session_id,kind,mime,bytes,duration,created_at,contributors) VALUES(?,?,?,?,?,?,?,?,?)",
          mid,
          u.id,
          sid,
          kind,
          mime,
          file.size,
          duration,
          now,
          JSON.stringify(contributors),
        ).run();
      } catch (error) {
        await env.BUCKET!.delete(mid);
        throw error;
      }
      return mid;
    };
    const discardFile = async (mid: string) => {
      await q("DELETE FROM media WHERE id=?", mid).run();
      await env.BUCKET?.delete(mid);
    };
    if (resource === "bootstrap" && request.method === "GET") {
      const templates = await all(
        "SELECT snapshot FROM templates WHERE visibility='public' OR owner_id=? ORDER BY created_at DESC LIMIT 200",
        user?.id || "",
      );
      const saved = user
        ? await all("SELECT template_id FROM saved WHERE user_id=?", user.id)
        : [];
      const sessions = user
        ? await all(
            "SELECT s.id,s.title,s.phase,s.mode,s.created_at,json_extract(s.snapshot,'$.image') image,(SELECT COUNT(*) FROM line_states l WHERE l.session_id=s.id AND l.status='approved') approved,json_array_length(s.snapshot,'$.lines') total FROM sessions s JOIN members m ON m.session_id=s.id WHERE m.user_id=? ORDER BY s.created_at DESC LIMIT 100",
            user.id,
          )
        : [];
      return json({
        user,
        scenes: [...scenes, ...templates.map((t) => JSON.parse(t.snapshot))],
        saved: saved.map((s) => s.template_id),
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
      await sceneById(b.id);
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
      if (!env.BUCKET) fail(503, "Сховище недоступне.");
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
      if (!object) fail(404, "Файл відсутній.");
      const headers = new Headers({
        "Content-Type": m.mime,
        "Content-Length": String(length),
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      });
      if (partial)
        headers.set(
          "Content-Range",
          `bytes ${offset}-${offset + length - 1}/${m.bytes}`,
        );
      return new Response(object!.body, {
        status: partial ? 206 : 200,
        headers,
      });
    }
    if (resource === "upload" && request.method === "POST") {
      auth();
      const f = await form();
      const file = f.get("file");
      if (!(file instanceof File)) fail(400, "Обери файл.");
      const kind = z.enum(["clip", "thumb", "background"]).parse(f.get("kind"));
      const duration = z.coerce
        .number()
        .finite()
        .min(0)
        .max(120)
        .parse(f.get("duration") || 0);
      const mid = await storeFile(file as File, kind, null, duration);
      return json({ id: mid, url: `/api/media/${mid}` }, 201);
    }
    if (resource === "templates" && request.method === "POST") {
      const u = auth();
      const b = sceneSchema.parse(await body());
      await checkOwnedAsset(b.video, "clip");
      await checkOwnedAsset(b.image, "thumb");
      if (b.background) await checkOwnedAsset(b.background, "background");
      let existing = b.id
        ? await one("SELECT * FROM templates WHERE id=?", b.id)
        : null;
      if (existing && existing.owner_id !== u.id) existing = null;
      const tid = existing ? existing.id : uid();
      const version = existing ? existing.version + 1 : 1;
      const result = {
        ...b,
        id: tid,
        version,
        owner: u.id,
        author: u.name,
        visibility: b.visibility || "private",
      };
      if (existing && b.version !== existing.version)
        fail(409, "Шаблон уже змінився. Перезавантаж його перед збереженням.");
      await db!.batch([
        existing
          ? q(
              "UPDATE templates SET title=?,visibility=?,version=?,snapshot=? WHERE id=?",
              b.title,
              result.visibility,
              version,
              JSON.stringify(result),
              tid,
            )
          : q(
              "INSERT INTO templates(id,owner_id,title,visibility,version,snapshot,created_at) VALUES(?,?,?,?,?,?,?)",
              tid,
              u.id,
              b.title,
              result.visibility,
              version,
              JSON.stringify(result),
              now,
            ),
        q(
          "INSERT INTO template_versions(template_id,version,snapshot,created_at) VALUES(?,?,?,?)",
          tid,
          version,
          JSON.stringify(result),
          now,
        ),
      ]);
      return json({ scene: result }, 201);
    }
    if (resource === "templates" && id && request.method === "DELETE") {
      const u = auth();
      const t = await one(
        "SELECT * FROM templates WHERE id=? AND owner_id=?",
        id,
        u.id,
      );
      if (!t) fail(403, "Шаблон недоступний.");
      const s = { ...JSON.parse(t!.snapshot), visibility: "private" };
      await q(
        "UPDATE templates SET visibility='private',snapshot=? WHERE id=?",
        JSON.stringify(s),
        id,
      ).run();
      return json({ ok: true });
    }
    if (resource === "sessions" && !id && request.method === "POST") {
      const u = auth();
      const b = z
        .object({
          templateId: z.string().max(100),
          postId: z.string().uuid().optional(),
          solo: z.boolean().optional(),
          mode: z.enum(["studio", "improv", "live", "blind"]).optional(),
        })
        .parse(await body());
      const sharedPost = b.postId
        ? await one(
            "SELECT snapshot FROM posts WHERE id=? AND (visibility IN ('public','unlisted') OR user_id=?)",
            b.postId,
            u.id,
          )
        : null;
      if (b.postId && !sharedPost) fail(404, "Озвучення недоступне.");
      const s = sharedPost
        ? (JSON.parse(sharedPost.snapshot) as Scene)
        : await sceneById(b.templateId);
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
      return json(
        { id: sid, invite, session: await sessionData(await member(sid)) },
        201,
      );
    }
    if (resource === "sessions" && id) {
      if (action === "join" && request.method === "POST") {
        const u = auth();
        const b = z.object({ invite: z.string().max(100) }).parse(await body());
        const s = await one("SELECT * FROM sessions WHERE id=?", id);
        if (!s) fail(404, "Кімнату не знайдено.");
        const existing = await one(
          "SELECT 1 FROM members WHERE session_id=? AND user_id=?",
          id,
          u.id,
        );
        if (!existing) {
          if (s!.locked)
            fail(403, "Ведучий закрив кімнату для нових учасників.");
          if (s!.invite_hash !== (await hash(b.invite)))
            fail(403, "Запрошення недійсне. Попроси нове посилання.");
          const count = await one(
            "SELECT COUNT(*) n FROM members WHERE session_id=?",
            id,
          );
          if (count!.n >= 8) fail(409, "У кімнаті вже 8 учасників.");
          await q(
            "INSERT INTO members(session_id,user_id,name,joined_at,last_seen) VALUES(?,?,?,?,?)",
            id,
            u.id,
            u.name,
            now,
            now,
          ).run();
        }
        return json(await sessionData(await member(id)));
      }
      let s = await member(id);
      const u = auth();
      const scene = snapshot(s);
      if (request.method === "GET") {
        await q(
          "UPDATE members SET last_seen=? WHERE session_id=? AND user_id=? AND last_seen<?",
          now,
          id,
          u.id,
          now - 10000,
        ).run();
        const oldHost = await one(
          "SELECT last_seen FROM members WHERE session_id=? AND user_id=?",
          id,
          s.host_id,
        );
        if (!oldHost || oldHost.last_seen < now - 60000) {
          const next = await one(
            "SELECT user_id FROM members WHERE session_id=? AND last_seen>? ORDER BY joined_at LIMIT 1",
            id,
            now - 30000,
          );
          if (next) {
            await q(
              "UPDATE sessions SET host_id=?,revision=revision+1 WHERE id=? AND host_id=? AND NOT EXISTS(SELECT 1 FROM members WHERE session_id=? AND user_id=? AND last_seen>?)",
              next.user_id,
              id,
              s.host_id,
              id,
              s.host_id,
              now - 60000,
            ).run();
            s = await member(id);
          }
        }
        return json(await sessionData(s));
      }
      if (action === "invite") {
        host(s);
        const invite = uid() + uid();
        await q(
          "UPDATE sessions SET invite_hash=? WHERE id=?",
          await hash(invite),
          id,
        ).run();
        return json({ invite });
      }
      if (action === "ready") {
        const b = z
          .object({
            ready: z.boolean().optional(),
            publish_ok: z.boolean().optional(),
          })
          .parse(await body());
        if (b.ready !== undefined)
          await q(
            "UPDATE members SET ready=?,last_seen=? WHERE session_id=? AND user_id=?",
            +b.ready,
            now,
            id,
            u.id,
          ).run();
        if (b.publish_ok !== undefined)
          await q(
            "UPDATE members SET publish_ok=? WHERE session_id=? AND user_id=?",
            +b.publish_ok,
            id,
            u.id,
          ).run();
        return json({ ok: true });
      }
      if (action === "chat") {
        const { text } = z.object({ text: shortText }).parse(await body());
        const recent = await one(
          "SELECT COUNT(*) n FROM messages WHERE session_id=? AND user_id=? AND created_at>?",
          id,
          u.id,
          now - 10000,
        );
        if (recent!.n >= 8)
          fail(429, "Зачекай кілька секунд перед наступним повідомленням.");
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
        if (s.revision !== b.revision)
          fail(409, "Стан кімнати змінився. Спробуй ще раз.");
        const people = await all(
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
            Object.keys(assignments).some(
              (k) => !scene.lines.some((l) => l.id === k),
            ) ||
            Object.values(assignments).some(
              (v) => !people.some((p) => p.user_id === v),
            )
          )
            fail(400, "Некоректний розподіл ролей.");
        }
        if (b.kind === "start") {
          if (scene.lines.some((l) => !assignments[l.id]))
            fail(400, "Спочатку розподіли всі репліки.");
          if (people.some((p) => !p.ready))
            fail(400, "Дочекайся готовності всіх учасників.");
          phase = "studio";
          playAt = mode === "live" || mode === "blind" ? now + 5000 : null;
        }
        if (b.kind === "lobby") phase = "lobby";
        if (b.kind === "mode") mode = b.mode || "studio";
        if (b.kind === "lock") locked = +!!b.locked;
        if (b.kind === "premiere") {
          if (!s.render_id) fail(400, "Спочатку створи фінальне відео.");
          phase = "premiere";
          playAt = null;
        }
        if (b.kind === "play") {
          if (s.phase !== "premiere" && mode !== "live" && mode !== "blind")
            fail(400, "Спільний старт недоступний у цьому режимі.");
          playAt = now + 5000;
        }
        if (b.kind === "kick") {
          if (
            !b.userId ||
            b.userId === u.id ||
            !people.some((p) => p.user_id === b.userId)
          )
            fail(400, "Не можна вилучити цього учасника.");
          assignments = Object.fromEntries(
            Object.entries(assignments).filter(([, v]) => v !== b.userId),
          );
        }
        const result = await q(
          "UPDATE sessions SET assignments=?,phase=?,mode=?,locked=?,play_at=?,revision=revision+1 WHERE id=? AND revision=?",
          JSON.stringify(assignments),
          phase,
          mode,
          locked,
          playAt,
          id,
          b.revision,
        ).run();
        if (!result.meta.changes)
          fail(409, "Стан кімнати змінився. Спробуй ще раз.");
        if (b.kind === "kick") {
          await q(
            "DELETE FROM members WHERE session_id=? AND user_id=?",
            id,
            b.userId,
          ).run();
          await q(
            "UPDATE sessions SET invite_hash=? WHERE id=?",
            await hash(uid() + uid()),
            id,
          ).run();
        }
        return json(await sessionData(await member(id)));
      }
      if (action === "takes") {
        const f = await form();
        const lineId = z.string().max(80).parse(f.get("lineId"));
        const takeId = z.string().uuid().parse(f.get("id"));
        const duration = z.coerce
          .number()
          .finite()
          .min(0.1)
          .max(122)
          .parse(f.get("duration"));
        const line = scene.lines.find((l) => l.id === lineId);
        if (!line) fail(400, "Репліку не знайдено.");
        if (JSON.parse(s.assignments)[lineId] !== u.id)
          fail(403, "Ця репліка призначена іншому учаснику.");
        if (
          await one(
            "SELECT 1 FROM takes WHERE id=? AND session_id=? AND user_id=?",
            takeId,
            id,
            u.id,
          )
        )
          return json({ ok: true, id: takeId });
        if (duration > line!.end - line!.start + 2)
          fail(400, "Дубль довший за репліку.");
        // The per-user storage quota bounds uploads without leaving a line
        // permanently unrecordable after an arbitrary number of attempts.
        const file = f.get("file");
        if (!(file instanceof File)) fail(400, "Додай аудіозапис.");
        const mid = await storeFile(file as File, "take", id, duration);
        try {
          const committed = await db!.batch([
            q(
              "INSERT INTO takes(id,session_id,line_id,user_id,media_id,duration,created_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM sessions s JOIN members m ON m.session_id=s.id WHERE s.id=? AND m.user_id=? AND json_extract(s.assignments,?)=?)",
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
              "Роль змінилася під час запису. Дубль залишено на пристрої.",
            );
        } catch (e) {
          await discardFile(mid);
          if (
            await one(
              "SELECT 1 FROM takes WHERE id=? AND session_id=? AND user_id=?",
              takeId,
              id,
              u.id,
            )
          )
            return json({ ok: true, id: takeId });
          throw e;
        }
        return json({ ok: true, id: takeId }, 201);
      }
      if (action === "line") {
        const b = z
          .object({
            lineId: z.string().max(80),
            takeId: z.string().uuid(),
            status: z.enum(["recorded", "approved", "retake"]),
          })
          .parse(await body());
        if (s.host_id !== u.id && JSON.parse(s.assignments)[b.lineId] !== u.id)
          fail(403, "Обирати дубль може виконавець або ведучий.");
        if (
          !(await one(
            "SELECT 1 FROM takes WHERE id=? AND session_id=? AND line_id=?",
            b.takeId,
            id,
            b.lineId,
          ))
        )
          fail(400, "Дубль не належить цій репліці.");
        await db!.batch([
          q(
            "INSERT INTO line_states(session_id,line_id,take_id,status) VALUES(?,?,?,?) ON CONFLICT(session_id,line_id) DO UPDATE SET take_id=excluded.take_id,status=excluded.status",
            id,
            b.lineId,
            b.takeId,
            b.status,
          ),
          q(
            "UPDATE sessions SET take_revision=take_revision+1,render_id=NULL WHERE id=?",
            id,
          ),
        ]);
        return json({ ok: true });
      }
      if (action === "render") {
        host(s);
        const f = await form();
        const revision = z.coerce.number().int().parse(f.get("revision"));
        if (revision !== s.take_revision)
          fail(409, "Дублі змінилися під час експорту. Створи відео ще раз.");
        const count = await one(
          "SELECT COUNT(*) n FROM line_states WHERE session_id=? AND status='approved'",
          id,
        );
        if (count!.n !== scene.lines.length)
          fail(400, "Підтвердь фінальний дубль для кожної репліки.");
        const file = f.get("file");
        if (!(file instanceof File)) fail(400, "Відеофайл відсутній.");
        const contributors = (
          await all(
            "SELECT DISTINCT t.user_id FROM takes t JOIN line_states l ON l.take_id=t.id WHERE l.session_id=?",
            id,
          )
        ).map((t) => t.user_id);
        const mid = await storeFile(
          file as File,
          "render",
          id,
          scene.duration,
          undefined,
          contributors,
        );
        try {
          const result = await q(
            "UPDATE sessions SET render_id=?,phase='premiere',play_at=NULL,revision=revision+1 WHERE id=? AND take_revision=? AND host_id=?",
            mid,
            id,
            revision,
            u.id,
          ).run();
          if (!result.meta.changes)
            fail(409, "Дублі або ведучий змінилися. Повтори експорт.");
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
        if (!s.render_id) fail(400, "Спочатку створи готове відео.");
        if (b.visibility !== "private") {
          const p = await one(
            "SELECT COUNT(*) n FROM media f,json_each(f.contributors) c LEFT JOIN members m ON m.user_id=c.value AND m.session_id=? WHERE f.id=? AND COALESCE(m.publish_ok,0)=0",
            id,
            s.render_id,
          );
          if (p!.n)
            fail(400, "Усі учасники мають дозволити публікацію у кімнаті.");
        }
        const pid = uid();
        await q(
          "INSERT INTO posts(id,session_id,user_id,name,title,snapshot,media_id,visibility,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
          pid,
          id,
          u.id,
          u.name,
          b.title,
          s.snapshot,
          s.render_id,
          b.visibility,
          now,
        ).run();
        return json({ id: pid });
      }
    }
    if (resource === "feed" && request.method === "GET") {
      const rows = await all(
        "SELECT p.*,(SELECT COUNT(*) FROM reactions r WHERE r.post_id=p.id) likes,EXISTS(SELECT 1 FROM reactions r WHERE r.post_id=p.id AND r.user_id=?) liked FROM posts p WHERE p.visibility='public' OR p.user_id=? ORDER BY p.created_at DESC LIMIT 100",
        user?.id || "",
        user?.id || "",
      );
      return json(
        rows.map((p) => ({ ...p, snapshot: JSON.parse(p.snapshot) })),
      );
    }
    if (resource === "posts" && id) {
      const p = await one("SELECT * FROM posts WHERE id=?", id);
      if (
        !p ||
        !(
          p.visibility === "public" ||
          p.visibility === "unlisted" ||
          p.user_id === user?.id
        )
      )
        fail(404, "Озвучення недоступне.");
      if (request.method === "GET")
        return json({
          ...p,
          snapshot: JSON.parse(p!.snapshot),
          comments: await all(
            "SELECT id,name,text,created_at FROM comments WHERE post_id=? ORDER BY created_at LIMIT 100",
            id,
          ),
          likes: (await one(
            "SELECT COUNT(*) n FROM reactions WHERE post_id=?",
            id,
          ))!.n,
        });
      const u = auth();
      if (action === "like") {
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
      if (action === "comment") {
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
      if (request.method === "DELETE") {
        if (p!.user_id !== u.id) fail(403, "Це озвучення іншого автора.");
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
          "Автотранскрипцію ще не підключено. Додай репліки вручну або імпортуй SRT.",
        );
      const { mediaId } = z
        .object({ mediaId: z.string().uuid() })
        .parse(await body());
      const media = await one(
        "SELECT * FROM media WHERE id=? AND owner_id=? AND kind='clip'",
        mediaId,
        u.id,
      );
      if (!media) fail(403, "Кліп недоступний.");
      const cached = await one(
        "SELECT * FROM processing WHERE media_id=?",
        mediaId,
      );
      if (cached?.status === "done") return json(JSON.parse(cached.result));
      const claim = await q(
        "INSERT INTO processing(media_id,status,updated_at) VALUES(?,'running',?) ON CONFLICT(media_id) DO UPDATE SET status='running',updated_at=excluded.updated_at WHERE processing.status='failed' OR processing.updated_at<?",
        mediaId,
        now,
        now - 600000,
      ).run();
      if (!claim.meta.changes)
        fail(409, "Цей кліп уже обробляється. Спробуй за хвилину.");
      try {
        const object = await env.BUCKET!.get(mediaId);
        if (!object) fail(404, "Відео відсутнє.");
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
        const r = await fetch(
          "https://api.openai.com/v1/audio/transcriptions",
          {
            method: "POST",
            headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}` },
            body: f,
            signal: AbortSignal.timeout(120000),
          },
        );
        if (!r.ok)
          fail(
            502,
            "Сервіс транскрипції не зміг обробити кліп. Перевір формат або спробуй пізніше.",
          );
        const result = (await r.json()) as any;
        const output = {
          language: result.language,
          characters: [{ id: "speaker1", name: "Спікер 1", color: "#a78bfa" }],
          lines: (result.segments || [])
            .filter(
              (s: any) =>
                Number.isFinite(s.start) &&
                Number.isFinite(s.end) &&
                s.end > s.start,
            )
            .map((s: any, i: number) => ({
              id: `ai-${i}`,
              characterId: "speaker1",
              text: String(s.text).trim(),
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
    fail(404, "Дію не знайдено.");
  } catch (error) {
    if (error instanceof HttpError)
      return json({ error: error.message }, error.status);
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
        error:
          "Не вдалося зберегти зміни. Твої дані залишаються на екрані — спробуй ще раз.",
      },
      503,
    );
  }
}
