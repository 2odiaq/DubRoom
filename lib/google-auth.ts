import { createRemoteJWKSet, jwtVerify, SignJWT } from "jose";
import type { User } from "./types";

const keys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
const lifetime = 7 * 86400;
const session = "dubroom_session";
const challenge = "dubroom_nonce";
const noCache = { "Cache-Control": "private, no-store" };

function read(req: Request, key: string) {
  return req.headers.get("cookie")?.split(";").map(s => s.trim())
    .find(s => s.startsWith(key + "="))?.slice(key.length + 1);
}

function secret(env: Cloudflare.Env) {
  if (env.SESSION_SECRET && env.SESSION_SECRET.length >= 32)
    return new TextEncoder().encode(env.SESSION_SECRET);
}

export async function sessionUser(req: Request, env: Cloudflare.Env): Promise<User | null> {
  const token = read(req, session);
  const key = secret(env);
  if (!token || !key) return null;
  try {
    const { payload } = await jwtVerify(token, key, {
      issuer: "dubroom", algorithms: ["HS256"], requiredClaims: ["exp", "sub"],
    });
    if (payload.sub && typeof payload.name === "string")
      return { id: payload.sub, name: payload.name };
  } catch { /* Expired and invalid sessions are anonymous. */ }
  return null;
}

export async function authRoute(req: Request, env: Cloudflare.Env, jwks = keys) {
  const url = new URL(req.url);
  const cookie = (key: string, value: string, age: number) =>
    key + "=" + value + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + age +
    (url.protocol === "https:" ? "; Secure" : "");
  const error = (status: number) => new Response(null, { status, headers: noCache });
  if (req.method !== "POST") return error(405);
  if (req.headers.get("origin") !== url.origin) return error(403);
  if (url.pathname === "/api/auth/logout")
    return new Response(null, { status: 303, headers: {
      ...noCache, Location: "/", "Set-Cookie": cookie(session, "", 0),
    }});
  const key = secret(env);
  const clientId = env.GOOGLE_CLIENT_ID;
  if (!clientId || !key) return error(503);
  if (url.pathname === "/api/auth/start") {
    const nonce = crypto.randomUUID();
    return Response.json({ clientId, nonce }, { headers: {
      ...noCache, "Set-Cookie": cookie(challenge, nonce, 600),
    }});
  }
  if (url.pathname !== "/api/auth/google") return error(404);
  const nonce = read(req, challenge);
  if (!nonce) return error(401);
  if (!req.headers.get("content-type")?.startsWith("text/plain") ||
      Number(req.headers.get("content-length") ?? Infinity) > 8192) return error(400);
  try {
    const { payload } = await jwtVerify(await req.text(), jwks, {
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      audience: clientId, algorithms: ["RS256"], requiredClaims: ["exp", "sub", "iat"],
      maxTokenAge: "10m", clockTolerance: 30,
    });
    if (!payload.sub || payload.nonce !== nonce) return error(401);
    const name = typeof payload.name === "string" ? payload.name.trim().slice(0, 50) : "";
    const token = await new SignJWT({ name: name || "Participant" })
      .setProtectedHeader({ alg: "HS256" }).setSubject("google:" + payload.sub)
      .setIssuer("dubroom").setIssuedAt().setExpirationTime("7d").sign(key);
    const headers = new Headers(noCache);
    headers.append("Set-Cookie", cookie(session, token, lifetime));
    headers.append("Set-Cookie", cookie(challenge, "", 0));
    return new Response(null, { status: 204, headers });
  } catch {
    return error(401);
  }
}
