import { createHash, randomBytes, randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { query } from "./db";

const sessionCookie = "hosts_hub_session";
const stateCookie = "hosts_hub_oauth_state";
const secret = () => {
  const value = process.env.AUTH_SECRET;
  if (!value && process.env.NODE_ENV === "production") throw new Error("AUTH_SECRET is required in production");
  if (value && value.length < 32) throw new Error("AUTH_SECRET must contain at least 32 characters");
  return new TextEncoder().encode(value || "development-only-auth-secret-change-me");
};

export type Actor = { kind: "admin" | "device"; id: string; login: string; scopes: string[] };

export async function startGithubLogin(request: Request): Promise<Response> {
  const clientId = process.env.GITHUB_CLIENT_ID;
  if (!clientId) return new Response("GitHub OAuth 尚未配置", { status: 503 });
  const state = randomBytes(24).toString("base64url");
  const url = new URL("https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", `${process.env.APP_URL || new URL(request.url).origin}/api/auth/github/callback`);
  url.searchParams.set("scope", "read:user");
  const response = Response.redirect(url);
  response.headers.append("set-cookie", `${stateCookie}=${state}; HttpOnly; Path=/; SameSite=Lax; Max-Age=600${process.env.NODE_ENV === "production" ? "; Secure" : ""}`);
  return response;
}

export async function finishGithubLogin(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookie = (await cookies()).get(stateCookie)?.value;
  if (!code || !state || !cookie || cookie !== state) return new Response("OAuth state 无效", { status: 400 });
  const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: process.env.GITHUB_CLIENT_ID, client_secret: process.env.GITHUB_CLIENT_SECRET, code }),
  });
  if (!tokenResponse.ok) return new Response("GitHub OAuth 交换失败", { status: 502 });
  const token = (await tokenResponse.json()) as { access_token?: string };
  if (!token.access_token) return new Response("GitHub OAuth 未返回令牌", { status: 502 });
  const userResponse = await fetch("https://api.github.com/user", { headers: { Authorization: `Bearer ${token.access_token}`, Accept: "application/vnd.github+json", "User-Agent": "hosts-hub" } });
  if (!userResponse.ok) return new Response("GitHub 用户验证失败", { status: 502 });
  const user = (await userResponse.json()) as { login?: string; id?: number; name?: string | null };
  const allowed = process.env.GITHUB_ALLOWED_LOGIN?.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean) || [];
  if (!user.login || !user.id || (allowed.length > 0 && !allowed.includes(user.login.toLowerCase()))) return new Response("该 GitHub 账号没有 Hosts Hub 权限", { status: 403 });
  const jwt = await new SignJWT({ login: user.login, githubId: user.id, name: user.name || user.login, scopes: ["admin"] }).setProtectedHeader({ alg: "HS256" }).setSubject(String(user.id)).setIssuedAt().setExpirationTime("7d").sign(secret());
  const response = Response.redirect(new URL("/", request.url));
  response.headers.append("set-cookie", `${sessionCookie}=${jwt}; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800${process.env.NODE_ENV === "production" ? "; Secure" : ""}`);
  response.headers.append("set-cookie", `${stateCookie}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${process.env.NODE_ENV === "production" ? "; Secure" : ""}`);
  return response;
}

export async function getSession(): Promise<Actor | null> {
  const value = (await cookies()).get(sessionCookie)?.value;
  if (!value) return null;
  try {
    const { payload } = await jwtVerify(value, secret());
    if (typeof payload.login !== "string" || typeof payload.sub !== "string") return null;
    return { kind: "admin", id: payload.sub, login: payload.login, scopes: ["admin", "read", "write"] };
  } catch { return null; }
}

function hashToken(token: string): string { return createHash("sha256").update(token).digest("hex"); }

export async function createDeviceToken(label: string, scopes: string[], expiresAt: string | null): Promise<string> {
  const token = `hh_${randomBytes(32).toString("base64url")}`;
  await query("insert into device_tokens(id, label, token_hash, scopes, expires_at) values ($1, $2, $3, $4, $5)", [randomUUID(), label, hashToken(token), scopes, expiresAt]);
  return token;
}

export async function listDeviceTokens(): Promise<{ id: string; label: string; scopes: string[]; expiresAt: string | null; lastUsedAt: string | null; createdAt: string }[]> {
  const rows = await query<{ id: string; label: string; scopes: string[]; expires_at: Date | string | null; last_used_at: Date | string | null; created_at: Date | string }>("select id, label, scopes, expires_at, last_used_at, created_at from device_tokens order by created_at desc", []);
  return rows.map((row) => ({ id: row.id, label: row.label, scopes: row.scopes, expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null, lastUsedAt: row.last_used_at ? new Date(row.last_used_at).toISOString() : null, createdAt: new Date(row.created_at).toISOString() }));
}

export async function revokeDeviceToken(id: string): Promise<void> {
  await query("delete from device_tokens where id = $1", [id]);
}

export async function getDeviceActor(request: Request): Promise<Actor | null> {
  const header = request.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;
  const rows = await query<{ id: string; label: string; scopes: string[]; expires_at: Date | string | null }>("select id, label, scopes, expires_at from device_tokens where token_hash = $1", [hashToken(token)]);
  const row = rows[0];
  if (!row || (row.expires_at && new Date(row.expires_at).getTime() <= Date.now())) return null;
  await query("update device_tokens set last_used_at = now() where id = $1", [row.id]);
  return { kind: "device", id: row.id, login: row.label, scopes: row.scopes || [] };
}

export async function requireActor(request: Request, scope: "read" | "write" | "admin" = "read"): Promise<Actor> {
  const session = await getSession();
  const actor = session || await getDeviceActor(request);
  if (!actor || !actor.scopes.includes(scope) && !actor.scopes.includes("admin")) throw new Response("需要有效权限", { status: 401 });
  return actor;
}

export function sameOrigin(request: Request): void {
  if (request.headers.get("authorization")) return;
  const origin = request.headers.get("origin");
  if (origin && origin !== (process.env.APP_URL || new URL(request.url).origin)) throw new Response("来源校验失败", { status: 403 });
}
