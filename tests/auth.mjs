import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { generateKeyPair, SignJWT } from "jose";

const { outputFiles } = await build({
  entryPoints: ["lib/google-auth.ts"], bundle: true, format: "esm", write: false,
});
const { authRoute, sessionUser } = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);
const env = { GOOGLE_CLIENT_ID: "test", SESSION_SECRET: crypto.randomUUID() };
const origin = "https://dubroom.example";
function post(path, cookie = "", body = "") {
  return new Request(origin + "/api/auth/" + path, {
    method: "POST", body, headers: { origin, cookie, "content-length": String(body.length) },
  });
}

test("Google login binds tokens to the browser and client, then restores a signed session", async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const start = await authRoute(post("start"), env);
  const { nonce } = await start.json();
  const cookie = start.headers.get("set-cookie").split(";")[0];
  const login = async (challenge, audience) => {
    const jwt = await new SignJWT({ nonce: challenge, name: "Singer" })
      .setProtectedHeader({ alg: "RS256" }).setSubject("123").setIssuedAt()
      .setExpirationTime("5m").setIssuer("https://accounts.google.com")
      .setAudience(audience).sign(privateKey);
    return authRoute(post("google", cookie, jwt), env, async () => publicKey);
  };
  assert.equal((await login("wrong", "test")).status, 401);
  assert.equal((await login(nonce, "other")).status, 401);
  const response = await login(nonce, "test");
  assert.equal(response.status, 204);
  const session = response.headers.getSetCookie()[0];
  assert.match(session, /HttpOnly; SameSite=Lax; Max-Age=604800; Secure/);
  const value = session.split(";")[0];
  assert.deepEqual(await sessionUser(post("", value), env), { id: "google:123", name: "Singer" });
  assert.equal(await sessionUser(post("", value + "x"), env), null);
  const logout = await authRoute(post("logout", value), env);
  assert.match(logout.headers.get("set-cookie"), /dubroom_session=;.*Max-Age=0/);
});

test("reject cross-origin auth requests and ignore client-supplied identity headers", async () => {
  const req = post("start");
  req.headers.set("origin", "https://other.example");
  req.headers.set("oai-authenticated-user-id", "123");
  req.headers.set("oai-authenticated-user-email", "example@example.org");
  assert.equal((await authRoute(req, env)).status, 403);
  assert.equal(await sessionUser(req, env), null);
});
