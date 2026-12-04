import { createHash, randomBytes, randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { query } from "./db";

const sessionCookie = "hosts_hub_session";
const stateCookie = "hosts_hub_oauth_state";
const secret = () => {
  const value = process.env.AUTH_SECRET;
  if (!value || value.length < 32) throw new Error("AUTH_SECRET must contain at least 32 random characters");
  return new TextEncoder().encode(value);
};

export type Actor = { kind: "admin" | "device"; id: string; login: string; scopes: string[] };

function requestOrigin(request: Request): string {
  return new URL(request.url).origin;
}

function callbackUrl(request: Request): string {
  return new URL("/api/auth/github/callback", requestOrigin(request)).toString();
}

export async function startGithubLogin(request: Request): Promise<Response> {
  const clientId = process.env.GITHUB_CLIENT_ID;
  if (!clientId || !process.env.GITHUB_CLIENT_SECRET || !process.env.GITHUB_ALLOWED_LOGIN?.trim()) return new Response("GitHub OAuth 尚未配置", { status: 503 });
  try { secret(); } catch { return new Response("会话密钥尚未配置", { status: 503 }); }
  const state = randomBytes(24).toString("base64url");
  const url = new URL("https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", callbackUrl(request));
  url.searchParams.set("scope", "read:user");
  url.searchParams.set("state", state);
  const response = new Response(null, { status: 302, headers: { Location: url.toString(), "Cache-Control": "no-store" } });
  response.headers.append("set-cookie", `${stateCookie}=${state}; HttpOnly; Path=/; SameSite=Lax; Max-Age=600${process.env.NODE_ENV === "production" ? "; Secure" : ""}`);
  return response;
}

export async function finishGithubLogin(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookie = (await cookies()).get(stateCookie)?.value;
  if (!code || !state || !cookie || cookie !== state) return new Response("OAuth state 无效", { status: 400 });
  const redirectUri = callbackUrl(request);
  const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: process.env.GITHUB_CLIENT_ID, client_secret: process.env.GITHUB_CLIENT_SECRET, code, redirect_uri: redirectUri }),
  });
  if (!tokenResponse.ok) return new Response("GitHub OAuth 交换失败", { status: 502 });
  const token = (await tokenResponse.json()) as { access_token?: string; error?: string; error_description?: string };
  if (!token.access_token) {
    console.error("github token exchange failed", token.error, token.error_description);
    return new Response(`GitHub OAuth 未返回令牌${token.error ? `：${token.error}` : ""}`, { status: 502 });
  }
  const userResponse = await fetch("https://api.github.com/user", { headers: { Authorization: `Bearer ${token.access_token}`, Accept: "application/vnd.github+json", "User-Agent": "hosts-hub" } });
  if (!userResponse.ok) return new Response("GitHub 用户验证失败", { status: 502 });
  const user = (await userResponse.json()) as { login?: string; id?: number; name?: string | null };
  const allowed = process.env.GITHUB_ALLOWED_LOGIN?.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean) || [];
  if (!user.login || !user.id || !allowed.includes(user.login.toLowerCase())) return new Response("该 GitHub 账号没有 Hosts Hub 权限", { status: 403 });
  const jwt = await new SignJWT({ login: user.login, githubId: user.id, name: user.name || user.login, scopes: ["admin"] }).setProtectedHeader({ alg: "HS256" }).setSubject(String(user.id)).setIssuedAt().setExpirationTime("7d").sign(secret());
  const response = new Response(null, { status: 302, headers: { Location: new URL("/", request.url).toString(), "Cache-Control": "no-store" } });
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
    if (!process.env.GITHUB_ALLOWED_LOGIN?.split(",").some((login) => login.trim().toLowerCase() === String(payload.login).toLowerCase())) return null;
    return { kind: "admin", id: payload.sub, login: payload.login, scopes: ["admin", "read", "write"] };
  } catch { return null; }
}

function hashToken(token: string): string { return createHash("sha256").update(token).digest("hex"); }

function parseScopes(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch { return []; }
}

export async function createDeviceToken(label: string, scopes: string[], expiresAt: string | null): Promise<string> {
  if (!label.trim() || label.length > 100 || !scopes.length || scopes.some((scope) => !["read", "write"].includes(scope))) throw new Response("设备名称或权限无效", { status: 400 });
  if (expiresAt && (!Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now())) throw new Response("过期时间必须在未来", { status: 400 });
  const token = `hh_${randomBytes(32).toString("base64url")}`;
  await query("insert into device_tokens(id, label, token_hash, scopes, expires_at) values (?, ?, ?, ?, ?)", [randomUUID(), label, hashToken(token), JSON.stringify(scopes), expiresAt]);
  return token;
}

export async function listDeviceTokens(): Promise<{ id: string; label: string; scopes: string[]; expiresAt: string | null; lastUsedAt: string | null; createdAt: string }[]> {
  const rows = await query<{ id: string; label: string; scopes: string; expires_at: string | null; last_used_at: string | null; created_at: string }>("select id, label, scopes, expires_at, last_used_at, created_at from device_tokens order by created_at desc", []);
  return rows.map((row) => ({ id: row.id, label: row.label, scopes: parseScopes(row.scopes), expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null, lastUsedAt: row.last_used_at ? new Date(row.last_used_at).toISOString() : null, createdAt: new Date(row.created_at).toISOString() }));
}

export async function revokeDeviceToken(id: string): Promise<void> {
  await query("delete from device_tokens where id = ?", [id]);
}

export async function getDeviceActor(request: Request): Promise<Actor | null> {
  const header = request.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;
  const rows = await query<{ id: string; label: string; scopes: string; expires_at: string | null }>("select id, label, scopes, expires_at from device_tokens where token_hash = ?", [hashToken(token)]);
  const row = rows[0];
  if (!row || (row.expires_at && new Date(row.expires_at).getTime() <= Date.now())) return null;
  await query("update device_tokens set last_used_at = ? where id = ?", [new Date().toISOString(), row.id]);
  return { kind: "device", id: row.id, login: row.label, scopes: parseScopes(row.scopes) };
}

export async function requireActor(request: Request, scope: "read" | "write" | "admin" = "read"): Promise<Actor> {
  const actor = request.headers.has("authorization") ? await getDeviceActor(request) : await getSession();
  if (!actor) throw new Response("需要有效权限", { status: 401 });
  if (!actor.scopes.includes(scope) && !actor.scopes.includes("admin")) throw new Response("权限不足", { status: 403 });
  if (!["GET", "HEAD"].includes(request.method) && actor.kind === "admin") sameOrigin(request);
  return actor;
}

export function sameOrigin(request: Request): void {
  if (request.headers.get("authorization")) return;
  const origin = request.headers.get("origin");
  const allowed = new Set([requestOrigin(request)]);
  if (process.env.APP_URL) {
    try { allowed.add(new URL(process.env.APP_URL).origin); } catch { /* ignore malformed APP_URL */ }
  }
  if (!origin || !allowed.has(origin)) throw new Response("来源校验失败", { status: 403 });
}
