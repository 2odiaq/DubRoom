import assert from "node:assert/strict";
import { test } from "node:test";

// Exercise vinext's multipart middleware, which the isolated Worker tests skip.
// An unsigned request should reach DubRoom's authentication check before any write.
const origin = "http://localhost:5173";
for (const path of ["/api/upload", "/api/sessions/size-check/render"]) {
  test(`a 25 MiB video passes the framework limit on ${path}`, async () => {
    const form = new FormData();
    const video = new Blob([new Uint8Array(25 * 1024 * 1024)], { type: "video/mp4" });
    form.set("file", video, "clip.mp4");
    const response = await fetch(origin + path, { method: "POST", body: form });
    assert.equal(response.status, 401);
    assert.match((await response.json()).error, /^Sign in/);
  });
}
