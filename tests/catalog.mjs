import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, stat } from "node:fs/promises";
import { build } from "esbuild";

const { outputFiles } = await build({
  stdin: {
    contents:
      'export * from "./lib/catalog"; export * from "./lib/scenes"; export * from "./lib/starter-language"; export * from "./lib/language"; export * from "./lib/localize-message"',
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: "esm",
  write: false,
});
const {
  readInvitation,
  readDestination,
  matchesQuery,
  scenes,
  catalogAssets,
  starterScene,
  readLocale,
  localizeMessage,
} = await import(
  "data:text/javascript;base64," +
    Buffer.from(outputFiles[0].contents).toString("base64")
);

test("a complete invitation is confined to this app and cannot become an API path", () => {
  const origin = "https://dub.example";
  assert.deepEqual(readInvitation(origin + "/?room=r1&invite=s-2", origin), {
    id: "r1",
    invite: "s-2",
  });
  for (const bad of [
    "/?room=r",
    "/?room=../x&invite=s",
    "/other?room=r&invite=s",
    "/?room=abc&invite=%2F",
    ".example/?room=r&invite=s",
  ])
    assert.equal(readInvitation(origin + bad, origin), null);
  assert.equal(readDestination("?dub=foo%2Fbar").dub, undefined);
  assert.equal(readDestination("?scene=bunny-solo").scene, "bunny-solo");
});

test("English is the default and Ukrainian is opt-in", () => {
  assert.equal(readLocale(undefined), "en");
  assert.equal(readLocale("unknown"), "en");
  assert.equal(readLocale("uk"), "uk");
  const error = "The maximum file size is 25 MB.";
  assert.equal(localizeMessage(error, "en"), error);
  assert.equal(localizeMessage(error, "uk"), "Максимальний розмір: 25 МБ.");
  assert.equal(localizeMessage("Scene not found.", "uk"), "Сцену не знайдено.");
  for (const scene of scenes) {
    const translated = starterScene(scene, "uk");
    assert.equal(translated.language, "Українська");
    assert.ok(translated.characters.every((c) => c.name));
    assert.ok(translated.lines.every((line) => line.text));
    assert.equal(starterScene(translated, "en"), scene);
  }
});

test("searches the actual script, film and roles in the selected language", () => {
  assert.ok(
    matchesQuery(
      scenes[0],
      "  TEXTED    dragon  Sintel",
      String,
    ),
  );
  assert.ok(matchesQuery(starterScene(scenes[0], "uk"), "МАНДРІВНИЦЯ ЛАПИ", String));
  assert.ok(!matchesQuery(scenes[0], "deadline", String));
});

test("catalog assets are local, seekable, credited and fit the clip duration", async () => {
  assert.equal(scenes.length, 6);
  assert.equal(new Set(scenes.map((s) => s.image)).size, 6);
  await Promise.all(
    catalogAssets.map(async (scene) => {
      assert.equal(scene.offset, 0);
      assert.match(scene.video, /^\/scenes\/[\w-]+\.mp4$/);
      assert.ok((await stat("public" + scene.background)).size > 10000, "starter scene has a background track");
      assert.match(scene.license, /Blender Foundation.*CC BY 3\.0/);
      const [video, poster] = await Promise.all([
        readFile("public" + scene.video),
        stat("public" + scene.image),
      ]);
      assert.ok(poster.size > 1000 && video.length < 25 * 1024 * 1024);
      assert.equal(video.toString("ascii", 4, 8), "ftyp");
      assert.ok(video.indexOf("moov") < video.indexOf("mdat"));
      const header = video.indexOf("mvhd");
      assert.ok(header > 0);
      const seconds =
        video.readUInt32BE(header + 20) / video.readUInt32BE(header + 16);
      assert.ok(Math.abs(seconds - scene.duration) < 0.1);
      assert.ok(
        scene.lines.every((l) => l.start < l.end && l.end <= scene.duration),
      );
    }),
  );
});
