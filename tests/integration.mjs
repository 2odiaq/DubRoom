import assert from "node:assert/strict";
import { readFile, readdir, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { Miniflare } from "miniflare";

const output = resolve(".sites-runtime/tests");
await mkdir(output, { recursive: true });
await build({
  entryPoints: ["tests/worker.ts"],
  outfile: resolve(output, "worker.mjs"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
});
await build({
  entryPoints: ["lib/domain.ts", "lib/render-download.ts"],
  outdir: output,
  outExtension: { ".js": ".mjs" },
  bundle: true,
  format: "esm",
  platform: "node",
  target: "es2022",
});
const { fairAssign, sceneSchema, parseSrt, toSrt, workload } = await import(
  pathToFileURL(resolve(output, "domain.mjs"))
);
const { fetchRender } = await import(pathToFileURL(resolve(output, "render-download.mjs")));
const mf = new Miniflare({
  modules: true,
  scriptPath: resolve(output, "worker.mjs"),
  compatibilityDate: "2026-05-22",
  d1Databases: ["DB"],
  r2Buckets: ["BUCKET"],
  cf: false,
  inspectorPort: undefined,
});
let assertions = 0;
function check(condition, message) {
  assert.ok(condition, message);
  assertions++;
}
async function request(path, user, body, expected = 200, extra = {}) {
  const headers = {
    ...(user ? { "x-test-user": user } : {}),
    ...(body instanceof FormData
      ? {}
      : body === undefined
        ? {}
        : { "Content-Type": "application/json" }),
    ...extra.headers,
  };
  let payload =
    body === undefined
      ? undefined
      : body instanceof FormData
        ? body
        : JSON.stringify(body);
  if (body instanceof FormData) {
    const encoded = new Response(body);
    headers["Content-Type"] = encoded.headers.get("content-type");
    payload = new Uint8Array(await encoded.arrayBuffer());
  }
  const r = await mf.dispatchFetch(`http://localhost/api/${path}`, {
    method: body === undefined ? "GET" : "POST",
    body: payload,
    ...extra,
    headers,
  });
  let data;
  if (r.headers.get("content-type")?.includes("json")) data = await r.json();
  else data = await r.arrayBuffer();
  const statuses = Array.isArray(expected) ? expected : [expected];
  assert.ok(
    statuses.includes(r.status),
    `${path} returned ${r.status}: ${JSON.stringify(data)}`,
  );
  assertions++;
  return data;
}
function fakeWav(seconds = 1) {
  const length = 8000 * seconds,
    data = new ArrayBuffer(44 + length * 2),
    v = new DataView(data);
  const write = (n, s) => {
    for (let i = 0; i < s.length; i++) v.setUint8(n + i, s.charCodeAt(i));
  };
  write(0, "RIFF");
  v.setUint32(4, 36 + length * 2, true);
  write(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true);
  v.setUint32(28, 16000, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  write(36, "data");
  v.setUint32(40, length * 2, true);
  for (let i = 0; i < length; i++)
    v.setInt16(44 + i * 2, Math.sin((i / 8000) * Math.PI * 2 * 440) * 5000, true);
  return new File([data], "synthetic.wav", { type: "audio/wav" });
}
function takeForm(line, id = crypto.randomUUID()) {
  const f = new FormData();
  f.append("id", id);
  f.append("lineId", line);
  f.append("duration", "1");
  f.append("file", fakeWav());
  return f;
}
try {
  const db = await mf.getD1Database("DB");
  for (const file of (await readdir("drizzle"))
    .filter((x) => x.endsWith(".sql"))
    .sort()) {
    const sql = await readFile(`drizzle/${file}`, "utf8");
    for (const statement of sql
      .split("--> statement-breakpoint")
      .map((x) => x.trim())
      .filter(Boolean))
      await db.prepare(statement).run();
  }
  const boot = await request("bootstrap");
  check(boot.user === null && boot.scenes.length === 6, "Anonymous catalog");
  const scene = boot.scenes[0];
  check(
    boot.scenes.every((item) => sceneSchema.safeParse(item).success),
    "Valid catalog timing",
  );
  check(workload(scene.lines).seconds > 0, "Catalog has spoken lines");
  check(
    boot.scenes.every(
      (item) =>
        item.language === "English" && !/\p{Script=Cyrillic}/u.test(JSON.stringify(item)),
    ),
    "Starter scripts default to English",
  );
  const legacy = sceneSchema.parse({ ...scene, genre: "Фентезі", difficulty: "Легка" });
  check(
    legacy.genre === "Fantasy" && legacy.difficulty === "Easy",
    "Legacy filters normalize to English",
  );
  const ukCatalog = await request("bootstrap", null, undefined, 200, {
    headers: { Cookie: "dubroom-language=uk" },
  });
  const ukStarter = ukCatalog.scenes[0];
  check(
    ukStarter.id === scene.id && ukStarter.lines[0].text !== scene.lines[0].text,
    "Language selection keeps the same scene and supplies its Ukrainian script",
  );
  const ukRoom = await request(
    "sessions",
    "language-test",
    { templateId: scene.id, locale: "uk" },
    201,
  );
  const reopened = await request(`sessions/${ukRoom.id}`, "language-test");
  check(
    reopened.snapshot.lines[0].text === ukStarter.lines[0].text,
    "Existing rooms keep the chosen script",
  );
  const unsigned = await request("sessions", null, { templateId: scene.id }, 401);
  check(unsigned.error.startsWith("Sign in"), "API errors default to English");
  await request("profile", "host", { name: "Host" }, 403, {
    headers: { Origin: "https://evil.example" },
  });
  await request("upload", "host", { notMultipart: true }, 400);
  const invalid = new FormData();
  invalid.set("kind", "clip");
  invalid.set("file", new File(["not a video"], "broken.mp4", { type: "video/mp4" }));
  await request("upload", "host", invalid, 400);
  await request("feed?mine=1", null, undefined, 401);
  const created = await request("sessions", "host", { templateId: scene.id }, 201);
  const sid = created.id;
  await request(`sessions/${sid}`, "outsider", undefined, 403);
  await request(`sessions/${sid}/join`, "guest", { invite: "incorrect" }, 403);
  await request(`sessions/${sid}/join`, "guest", { invite: created.invite });
  let session = await request(`sessions/${sid}`, "host");
  check(session.members.length === 2, "Guest joined");
  check(!("invite_hash" in session), "Invitation hash stays secret");
  await request(
    `sessions/${sid}/control`,
    "guest",
    { kind: "shuffle", revision: session.revision },
    403,
  );
  session = await request(`sessions/${sid}/control`, "host", {
    kind: "shuffle",
    revision: session.revision,
  });
  check(
    Object.keys(session.assignments).length === scene.lines.length,
    "All lines assigned",
  );
  check(new Set(Object.values(session.assignments)).size === 2, "Both players get roles");
  const hostLineId = scene.lines.find((l) => session.assignments[l.id] === "host").id;
  await request(`sessions/${sid}/takes`, "host", takeForm(hostLineId), 409);
  await request(
    `sessions/${sid}/control`,
    "host",
    { kind: "start", revision: session.revision },
    400,
  );
  await request(
    `sessions/${sid}/control`,
    "host",
    { kind: "shuffle", revision: session.revision - 1 },
    409,
  );
  await request(`sessions/${sid}/ready`, "host", {
    ready: true,
    publish_ok: true,
  });
  await request(`sessions/${sid}/ready`, "guest", { ready: true });
  session = await request(`sessions/${sid}/control`, "host", {
    kind: "start",
    revision: session.revision,
  });
  check(session.phase === "studio", "Ready room starts");
  const myLine = scene.lines.find((l) => session.assignments[l.id] === "host");
  const guestLine = scene.lines.find((l) => session.assignments[l.id] === "guest");
  await request(`sessions/${sid}/takes`, "host", takeForm(guestLine.id), 403);
  const firstForm = takeForm(myLine.id);
  const firstId = firstForm.get("id");
  await request(`sessions/${sid}/takes`, "host", firstForm, 201);
  await request(`sessions/${sid}/takes`, "host", takeForm(myLine.id, firstId));
  session = await request(`sessions/${sid}`, "guest");
  check(session.takes.length === 1, "Retry does not duplicate take");
  const firstTake = session.takes[0];
  await request(`media/${firstTake.media_id}`, "outsider", undefined, 403);
  const range = await request(`media/${firstTake.media_id}`, "guest", undefined, 206, {
    headers: { Range: "bytes=0-43" },
  });
  check(range.byteLength === 44, "Authorized ranged media response");
  const suffix = await request(`media/${firstTake.media_id}`, "guest", undefined, 206, {
    headers: { Range: "bytes=-12" },
  });
  check(suffix.byteLength === 12, "Suffix media range");
  await request(`media/${firstTake.media_id}`, "guest", undefined, 416, {
    headers: { Range: "bytes=9999999-" },
  });
  await request(
    `sessions/${sid}/line`,
    "guest",
    { lineId: myLine.id, takeId: firstId, status: "approved" },
    403,
  );
  await request(
    `sessions/${sid}/line`,
    "host",
    { lineId: guestLine.id, takeId: firstId, status: "approved" },
    400,
  );
  await request(`sessions/${sid}/line`, "host", {
    lineId: myLine.id,
    takeId: firstId,
    status: "approved",
  });
  for (const line of scene.lines.filter((l) => l.id !== myLine.id)) {
    const actor = session.assignments[line.id];
    const f = takeForm(line.id);
    await request(`sessions/${sid}/takes`, actor, f, 201);
    await request(`sessions/${sid}/line`, actor, {
      lineId: line.id,
      takeId: f.get("id"),
      status: "approved",
    });
  }
  session = await request(`sessions/${sid}`, "host");
  check(
    session.states.every((s) => s.status === "approved"),
    "Every selected take approved",
  );
  // This checks metadata/access/render state only. Browser encoder quality is tested separately.
  const renderForm = () => {
    const f = new FormData();
    f.append("revision", String(session.take_revision));
    f.append(
      "file",
      new File(
        [new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 109, 112, 52, 50])],
        "test.mp4",
        { type: "video/mp4" },
      ),
    );
    return f;
  };
  await request(`sessions/${sid}/render`, "guest", renderForm(), 403);
  const staleExport = renderForm();
  staleExport.set("revision", String(session.take_revision - 1));
  await request(`sessions/${sid}/render`, "host", staleExport, 409);
  await request(`sessions/${sid}/render`, "host", renderForm());
  session = await request(`sessions/${sid}`, "host");
  check(
    session.phase === "premiere" && session.render_id,
    "Rendered session reaches premiere",
  );
  const rendered = session.render_id;
  await request(`sessions/${sid}/takes`, "host", takeForm(myLine.id, firstId));
  await request(`sessions/${sid}/takes`, "host", takeForm(myLine.id), 409);
  await request(
    `sessions/${sid}/line`,
    "host",
    {
      lineId: myLine.id,
      takeId: firstId,
      status: "retake",
    },
    409,
  );
  await request(`sessions/${sid}/render`, "host", renderForm(), 409);
  check(
    (await request(`sessions/${sid}`, "host")).render_id === rendered,
    "A delayed recording cannot erase the premiere",
  );
  await request(
    `sessions/${sid}/publish`,
    "host",
    { title: "Test dub", visibility: "public" },
    400,
  );
  const publish = (visibility) =>
    request(`sessions/${sid}/publish`, "host", {
      title: "A finished dub",
      visibility,
    });
  const privateDub = await publish("private");
  await request(`posts/${privateDub.id}`, "guest", undefined, 404);
  await request(`media/${rendered}`, null, undefined, 403);
  await request(`sessions/${sid}/ready`, "guest", { publish_ok: true });
  const unlisted = await publish("unlisted");
  await request(`posts/${unlisted.id}`);
  check((await request("feed")).length === 0, "Link-only dubs stay out of public feed");
  const publicDub = await publish("public");
  const publicPath = `posts/${publicDub.id}`;
  const feed = await request("feed", "outsider");
  check(
    feed.length === 1 && feed[0].id === publicDub.id,
    "Only public dubs appear to others",
  );
  check(
    (await request("feed?mine=1", "outsider")).length === 0,
    "Personal feed excludes public dubs by others",
  );
  check(
    (await request("feed?mine=1", "host")).length === 3,
    "All visibilities included in personal feed",
  );
  await request(`media/${rendered}`);
  await request(`media/${firstTake.media_id}`, null, undefined, 403);
  await request(`${publicPath}/like`, "outsider", { liked: true });
  await request(`${publicPath}/like`, "outsider", { liked: true });
  await request(`${publicPath}/comment`, "outsider", {
    text: "Good performance",
  });
  const commentView = await request(publicPath, "outsider");
  check(
    commentView.liked && commentView.likes === 1 && commentView.comments.length === 1,
    "Direct post reflects one like and a comment",
  );
  await request(publicPath, "outsider", undefined, 403, { method: "DELETE" });
  const remix = await request(
    "sessions",
    "outsider",
    {
      postId: publicDub.id,
      templateId: scene.id,
      solo: true,
    },
    201,
  );
  check(
    remix.session.takes.length === 0 && remix.session.snapshot.title === scene.title,
    "Remix uses the scene, without original voice recordings",
  );
  await request(`sessions/${sid}/join`, "observer", { invite: created.invite });
  await request(`sessions/${sid}/ready`, "observer", { publish_ok: false });
  await request(publicPath);
  await request(`sessions/${sid}/ready`, "guest", { publish_ok: false });
  await request(publicPath, "outsider", undefined, 404);
  await request(`posts/${unlisted.id}`, null, undefined, 404);
  await request(`media/${rendered}`, "outsider", undefined, 403);
  check(
    (await request("feed?mine=1", "host")).every((p) => p.visibility === "private"),
    "Withdrawing a contributing voice hides public and link-only copies",
  );
  await request(`sessions/${sid}/ready`, "guest", { publish_ok: true });
  await request(publicPath, null, undefined, 404);
  const secondPost = await publish("public");
  await request(`posts/${secondPost.id}`, "host", undefined, 200, {
    method: "DELETE",
  });
  await request(`posts/${secondPost.id}`, null, undefined, 404);
  await request(`media/${rendered}`, null, undefined, 403);
  session = await request(`sessions/${sid}/control`, "host", {
    kind: "kick",
    userId: "guest",
    revision: session.revision,
  });
  await request(
    `sessions/${sid}/publish`,
    "host",
    { title: "No consent", visibility: "public" },
    400,
  );
  check(true, "Kicking a contributor cannot bypass publication consent");
  await request(`sessions/${sid}/join`, "guest", { invite: created.invite }, 403);
  await request(`sessions/${sid}/chat`, "guest", { text: "not allowed" }, 403);
  await request(`sessions/${sid}/chat`, "host", {
    text: "Synthetic local test message",
  });
  check(
    (await request(`sessions/${sid}`, "host")).messages.length === 1,
    "Chat is durable",
  );
  await request("saved", "host", { id: scene.id, saved: true });
  check(
    (await request("bootstrap", "host")).saved.includes(scene.id),
    "Saved scene persists",
  );
  const template = {
    ...scene,
    id: "",
    title: "Immutable custom template",
    visibility: "private",
  };
  const savedTemplate = await request("templates", "host", template, 201);
  const privateTemplatePath = `templates/${savedTemplate.scene.id}`;
  await request(privateTemplatePath, "outsider", undefined, 404);
  await request(privateTemplatePath, "host");
  const linkOnly = (
    await request(
      "templates",
      "host",
      {
        ...template,
        visibility: "unlisted",
        source: "https://example.test/",
        license: "Wrong",
      },
      201,
    )
  ).scene;
  const linkPath = `templates/${linkOnly.id}`;
  const byLink = await request(linkPath);
  check(
    byLink.id === linkOnly.id &&
      byLink.source === scene.source &&
      byLink.license === scene.license,
    "Unlisted link is accessible and preserves mandatory attribution",
  );
  check(
    !(await request("bootstrap")).scenes.some((s) => s.id === linkOnly.id),
    "Unlisted templates do not appear in the public catalog",
  );
  await request("saved", "observer", { id: linkOnly.id, saved: true });
  const savedBoot = await request("bootstrap", "observer");
  check(
    savedBoot.saved.includes(linkOnly.id) &&
      savedBoot.scenes.some((s) => s.id === linkOnly.id),
    "A saved unlisted scene is restored with its bookmark",
  );
  const linkedRoom = await request(
    "sessions",
    "observer",
    { templateId: linkOnly.id, solo: true },
    201,
  );
  await request(linkPath, "host", undefined, 200, { method: "DELETE" });
  await request(linkPath, "observer", undefined, 404);
  await request("templates", "host", linkOnly, 409);
  const hidden = await request(linkPath, "host");
  check(
    hidden.visibility === "private" && hidden.version === linkOnly.version + 1,
    "An old edit cannot restore a revoked sharing link",
  );
  const changes = await Promise.all(
    ["First draft", "Second draft"].map((title) =>
      request("templates", "host", { ...hidden, title }, [201, 409]),
    ),
  );
  const committed = changes.filter((r) => r.scene);
  check(
    committed.length === 1 &&
      (await request(linkPath, "host")).title === committed[0].scene.title,
    "Only one of two concurrent changes becomes the next version",
  );
  check(
    !(await request("bootstrap", "observer")).saved.includes(linkOnly.id),
    "A private template cannot be retrieved by a previous bookmark",
  );
  await request("saved", "observer", { id: linkOnly.id, saved: true }, 404);
  await request("saved", "observer", { id: linkOnly.id, saved: false });
  check(
    (await request(`sessions/${linkedRoom.id}`, "observer")).snapshot.id === linkOnly.id,
    "An existing room keeps its snapshot independently of template visibility",
  );
  const legacyVideo =
    "https://video.blender.org/object-storage/web_videos/0eb052d0-fd51-43e6-aa33-ecdbf77a5d40-480.mp4";
  const sintel = boot.scenes.find((s) => s.id === "sintel");
  const original = {
    ...sintel,
    video: legacyVideo,
    offset: 170,
    title: "Existing performance",
  };
  await db
    .prepare("UPDATE sessions SET snapshot=? WHERE id=?")
    .bind(JSON.stringify(original), linkedRoom.id)
    .run();
  const restored = (await request(`sessions/${linkedRoom.id}`, "observer")).snapshot;
  check(
    restored.video === sintel.video &&
      restored.offset === 0 &&
      restored.title === original.title,
    "An old room uses its matching local clip and keeps its script",
  );
  await db
    .prepare("UPDATE sessions SET snapshot=? WHERE id=?")
    .bind(JSON.stringify({ ...original, offset: 171 }), linkedRoom.id)
    .run();
  check(
    (await request(`sessions/${linkedRoom.id}`, "observer")).snapshot.video ===
      legacyVideo,
    "A different source time is never replaced with the wrong footage",
  );
  const upload = () => {
    const f = renderForm();
    f.set("kind", "clip");
    f.set("duration", String(template.duration));
    return f;
  };
  const clip = await request("upload", "host", upload(), 201);
  const custom = {
    ...template,
    video: clip.url,
    background: "",
    image: "",
    source: "https://example.test/",
  };
  await request("templates", "guest", custom, 403);
  const uploadedScene = (await request("templates", "host", custom, 201)).scene;
  check(uploadedScene.source === "", "Uploaded clips cannot set external source links");
  await request(`media/${clip.id}`, "outsider", undefined, 403);

  // The R2 object must remain inaccessible until the owning client commits
  // every numbered part. Retry a part and read across the boundary.
  const partBytes = 8 * 1024 * 1024;
  const ticket = await request(
    "upload/start",
    "host",
    {
      kind: "clip",
      mime: "video/mp4",
      size: partBytes + 4,
    },
    201,
  );
  const piece = new FormData();
  piece.set("uploadId", ticket.uploadId);
  piece.set("number", "1");
  const partPath = `upload/${ticket.mediaId}/part`;
  await request(partPath, "guest", piece, 404);
  await request(`media/${ticket.mediaId}`, "host", undefined, 404);
  piece.set("file", new Blob([new Uint8Array(partBytes)]));
  await request(partPath, "host", piece, 400);
  piece.set("file", new Blob([upload().get("file"), new Uint8Array(partBytes - 12)]));
  await request(partPath, "host", piece);
  const firstPart = await request(partPath, "host", piece);
  const finish = new FormData();
  finish.set("mediaId", ticket.mediaId);
  finish.set("uploadId", ticket.uploadId);
  finish.set("kind", "clip");
  finish.set("duration", "1200");
  finish.append("etag", firstPart.etag);
  await request("upload", "host", finish, 400);
  piece.set("number", "2");
  piece.set("file", new Blob(["tail"]));
  const tail = await request(partPath, "host", piece);
  finish.append("etag", tail.etag);
  await request("upload", "guest", finish, 404);
  finish.set("kind", "reference");
  await request("upload", "host", finish, 400);
  finish.set("kind", "clip");
  const longClip = await request("upload", "host", finish, 201);
  // Interrupt a middle range without raising a network error.
  const ranges = [], progress = [];
  const copy = await fetchRender(
    longClip.id,
    new AbortController().signal,
    (value) => progress.push(value),
    async (url, { headers }) => {
      ranges.push(headers.Range);
      const response = await mf.dispatchFetch("http://localhost" + url, {
        headers: { ...headers, "x-test-user": "host" },
      });
      if (ranges.length !== 2) return response;
      const short = (await response.arrayBuffer()).slice(0, 100);
      return new Response(short, { status: 206, headers: response.headers });
    },
  );
  check(ranges.length === 4 && ranges[1] === ranges[2], "Retry only the short range");
  check(progress.length === 3 && progress.at(-1) === 1, "Count only verified ranges");
  check(copy.size === partBytes + 4 && await copy.slice(-4).text() === "tail", "Keep final bytes");
  assert.deepEqual(await copy.slice(0, 12).arrayBuffer(), await upload().get("file").arrayBuffer());
  let attempts = 0;
  await assert.rejects(
    fetchRender(longClip.id, new AbortController().signal, () => {}, async () => {
      attempts++;
      return new Response("cut", {
        status: 206,
        headers: { "Content-Type": "video/mp4", "Content-Range": "bytes 0-9/10" },
      });
    }),
    /Incomplete video range/,
  );
  check(attempts === 3, "Stop after three incomplete responses without saving");
  const boundary = await request(`media/${longClip.id}`, "host", undefined, 206, {
    headers: { Range: `bytes=${partBytes - 1}-` },
  });
  check(
    new TextDecoder().decode(boundary) === "\0tail",
    "Multipart clip is byte-accurate at the seam",
  );
  const addTrack = async (kind) => {
    const form = new FormData();
    form.set("file", fakeWav());
    form.set("kind", kind);
    return request("upload", "host", form, 201);
  };
  const [reference, background] = await Promise.all([
    addTrack("reference"),
    addTrack("background"),
  ]);
  const episode = {
    ...custom,
    video: longClip.url,
    duration: 1200,
    background: background.url,
    reference: reference.url,
    lines: Array.from({ length: 400 }, (_, i) => ({
      ...scene.lines[0],
      id: "cue" + i,
      start: i * 3,
      end: i * 3 + 3,
    })),
  };
  await request("templates", "host", { ...episode, reference: background.url }, 403);
  await request("templates", "host", { ...episode, duration: 1201 }, 400);
  const episodeScene = (await request("templates", "host", episode, 201)).scene;
  const studio = await request("sessions", "host", { templateId: episodeScene.id }, 201);
  check(
    studio.session.snapshot.reference === reference.url &&
      studio.session.snapshot.background === background.url &&
      studio.session.snapshot.lines.at(-1).end === 1200,
    "A 20-minute script and separate stems survive room creation",
  );
  await request(`sessions/${studio.id}/join`, "guest", { invite: studio.invite });
  for (const track of [reference, background]) {
    await request(`media/${track.id}`, "outsider", undefined, 403);
    await request(`media/${track.id}`, "guest");
  }
  const abandoned = await request(
    "upload/start",
    "host",
    { kind: "render", mime: "video/webm", size: partBytes * 2 },
    201,
  );
  const cancel = new FormData();
  cancel.set("uploadId", abandoned.uploadId);
  await request(`upload/${abandoned.mediaId}/abort`, "host", cancel);
  check(
    !(await db
      .prepare("SELECT id FROM media WHERE id=?")
      .bind(abandoned.mediaId)
      .first()),
    "Cancel releases storage",
  );
  await request(
    "upload/start",
    "host",
    { kind: "clip", mime: "video/mp4", size: 1024 ** 3 + 1 },
    413,
  );
  const tooLong = upload();
  tooLong.set("duration", "1801");
  await request("upload", "host", tooLong, 400);
  await db
    .prepare(
      "INSERT INTO media(id,owner_id,kind,mime,bytes,created_at) VALUES(?,?,'clip','video/mp4',?,?)",
    )
    .bind(crypto.randomUUID(), "limited", 4096 * 1024 * 1024 - 12, Date.now())
    .run();
  const quota = await Promise.all([
    request("upload", "limited", upload(), [201, 413]),
    request("upload", "limited", upload(), [201, 413]),
  ]);
  check(
    quota.filter((item) => item.url).length === 1,
    "Concurrent uploads cannot claim the same available storage",
  );
  const oldSession = await request(
    "sessions",
    "host",
    { templateId: savedTemplate.scene.id, solo: true },
    201,
  );
  await request(
    "templates",
    "host",
    {
      ...savedTemplate.scene,
      title: "Version two",
      lines: savedTemplate.scene.lines.map((l, i) =>
        i ? l : { ...l, text: "A changed line" },
      ),
    },
    201,
  );
  const old = await request(`sessions/${oldSession.id}`, "host");
  check(
    old.snapshot.version === 1 && old.snapshot.lines[0].text === scene.lines[0].text,
    "Session pins immutable version",
  );
  await request(
    "templates",
    "host",
    { ...savedTemplate.scene, title: "Stale update" },
    409,
  );
  await request("sessions", "outsider", { templateId: savedTemplate.scene.id }, 404);
  await request(
    "templates",
    "host",
    { ...template, lines: [{ ...scene.lines[0], id: "__proto__" }] },
    400,
  );
  await request(
    "templates",
    "host",
    { ...template, lines: [{ ...scene.lines[0], end: 200 }] },
    400,
  );
  const migratedRoom = await request("sessions", "host", { templateId: "bunny" }, 201);
  await request(`sessions/${migratedRoom.id}/join`, "guest", {
    invite: migratedRoom.invite,
  });
  await db
    .prepare("UPDATE members SET last_seen=? WHERE session_id=? AND user_id=?")
    .bind(Date.now() - 120000, migratedRoom.id, "host")
    .run();
  check(
    (await request(`sessions/${migratedRoom.id}`, "guest")).host_id === "guest",
    "Host migration",
  );
  const fullRoom = await request("sessions", "host", { templateId: scene.id }, 201);
  const joinPath = `sessions/${fullRoom.id}/join`;
  const controlPath = `sessions/${fullRoom.id}/control`;
  const invite = { invite: fullRoom.invite };
  const locked = await request(controlPath, "host", {
    kind: "lock",
    locked: true,
    revision: 0,
  });
  await request(joinPath, "newcomer", invite, 403);
  await request(controlPath, "host", {
    kind: "lock",
    locked: false,
    revision: locked.revision,
  });
  await Promise.all([
    request(joinPath, "newcomer", invite),
    request(joinPath, "newcomer", invite),
  ]);
  const joins = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      request(joinPath, `guest-${i}`, invite, [200, 409]),
    ),
  );
  const attendees = (await request(`sessions/${fullRoom.id}`, "host")).members;
  check(
    attendees.length === 8 && joins.filter((result) => result.members).length === 6,
    "Only eight distinct participants are admitted across racing join requests",
  );
  const practice = await request(
    "sessions",
    "host",
    { templateId: "bunny-solo", solo: true },
    201,
  );
  for (let attempt = 0; attempt < 21; attempt++) {
    await request(
      `sessions/${practice.id}/takes`,
      "host",
      takeForm(practice.session.snapshot.lines[0].id),
      201,
    );
  }
  check(
    (await request(`sessions/${practice.id}`, "host")).takes.length === 21,
    "More than twenty attempts remain possible within the storage quota",
  );
  const retryId = crypto.randomUUID();
  const practiceTakes = `sessions/${practice.id}/takes`;
  const practiceLines = practice.session.snapshot.lines;
  await Promise.all(
    [0, 1].map(() =>
      request(practiceTakes, "host", takeForm(practiceLines[0].id, retryId), [200, 201]),
    ),
  );
  await request(practiceTakes, "host", takeForm(practiceLines[1].id, retryId), 409);
  const practiceState = await request(`sessions/${practice.id}`, "host");
  const stored = await db
    .prepare("SELECT COUNT(*) n FROM media WHERE session_id=?")
    .bind(practice.id)
    .first();
  check(
    practiceState.takes.length === 22 &&
      practiceState.take_revision === 22 &&
      stored.n === 22,
    "Concurrent retries add a single take and leave no duplicate media",
  );
  const parsed = parseSrt(
    "1\n00:00:01,500 --> 00:00:03,200\nПривіт, світе!\n\n2\n00:00:04,000 --> 00:00:05,000\nДруга репліка",
    "c0",
  );
  check(parsed.length === 2 && parsed[0].start === 1.5, "SRT parsing");
  check(
    parseSrt("WEBVTT\n\n00:03.250 --> 00:04.500 align:center\n<b>Hi!</b>", "c0")[0]
      ?.start === 3.25,
    "WebVTT cue settings and short clock format",
  );
  check(
    ["00:61,000", "-1:20", "00::02", "1:02:03:04"].every(
      (value) => parseSrt(`${value} --> 00:01:59,999\nInvalid`, "c0").length === 0,
    ),
    "Invalid subtitle clocks are not silently reinterpreted",
  );
  check(parseSrt(toSrt(parsed), "c0")[0].end === 3.2, "SRT round trip");
  for (let trial = 0; trial < 15; trial++) {
    const assignment = fairAssign(scene, ["one", "two"], false);
    check(
      Object.keys(assignment).length === scene.lines.length,
      "Fair assignment retains every line",
    );
    const grouped = scene.characters.map(
      (c) =>
        new Set(
          scene.lines.filter((l) => l.characterId === c.id).map((l) => assignment[l.id]),
        ).size,
    );
    check(
      grouped.every((n) => n === 1),
      "Character mode retains character integrity",
    );
  }
  console.log(
    `PASS: ${assertions} assertions — room access, concurrent joins, fair roles, stale revisions, take retries, quotas, media ranges, premiere, consent withdrawal, feed, remix, chat, template links and versions, host migration, SRT.`,
  );
} finally {
  await mf.dispose();
}
