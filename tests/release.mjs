import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";

const json = async (path) => JSON.parse(await readFile(path, "utf8"));

test("the built worker has the Sites manifest, DB and bucket bindings", async () => {
  const [source, manifest, wrangler, entry] = await Promise.all([
    json(".openai/hosting.json"),
    json("dist/.openai/hosting.json"),
    json("dist/server/wrangler.json"),
    stat("dist/server/index.js"),
  ]);
  assert.equal(manifest.project_id, source.project_id);
  assert.ok(source.project_id && entry.size > 0);
  assert.equal(manifest.d1, "DB");
  assert.equal(manifest.r2, "BUCKET");
  assert.ok(wrangler.d1_databases.some((db) => db.binding === manifest.d1));
  assert.ok(wrangler.r2_buckets.some((r2) => r2.binding === manifest.r2));
});

test("production contains all SQL migrations and catalog media unmodified", async () => {
  for (const [source, destination, pattern] of [
    ["drizzle", "dist/.openai/drizzle", /\.sql$/],
    ["public/scenes", "dist/client/scenes", /\.(webp|mp4|mp3)$/],
  ]) {
    const files = (await readdir(source)).filter((name) => pattern.test(name));
    assert.ok(files.length > 0);
    for (const name of files) {
      const [input, output] = await Promise.all(
        [source, destination].map((dir) => readFile(join(dir, name))),
      );
      assert.ok(input.equals(output), name);
    }
  }
});

test("no test routes, local sign-in simulation or local credentials ship", async () => {
  const entries = await readdir("dist", {
    recursive: true,
    withFileTypes: true,
  });
  for (const entry of entries) {
    assert.doesNotMatch(entry.name, /^(\.env|\.dev\.vars|\.wrangler|\.git$)/);
    if (!entry.isFile() || !/\.(js|mjs|json)$/.test(entry.name)) continue;
    const data = await readFile(join(entry.parentPath, entry.name), "utf8");
    assert.ok(
      !/x-test-user|__sites_local_auth|local_seedy|synthetic-check|\/media-check\b/.test(
        data,
      ),
      `Development code found in ${entry.name}`,
    );
  }
});
