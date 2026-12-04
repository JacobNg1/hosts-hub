import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { decryptSecret, encryptSecret } from "./crypto";
import { query } from "./db";
import type { Schedule } from "./types";

export type R2Config = { endpoint: string; accessKeyId: string; secretAccessKey: string; bucket: string; prefix: string };
export type R2View = { endpoint: string; accessKeyId: string; bucket: string; prefix: string; secretSet: boolean; source: "database" | "environment" };
export type ApiKeyView = { configured: boolean; hint: string | null; createdAt: string | null };

export const syncIntervals = [0, 0.5, 1, 2, 4, 6, 12];
const allDays = [0, 1, 2, 3, 4, 5, 6];
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutesOf = (value: string) => { const [hour, minute] = value.split(":").map(Number); return hour * 60 + minute; };
const timezoneOf = (value: unknown) => {
  const zone = typeof value === "string" && value.trim() ? value.trim() : "Asia/Shanghai";
  try { new Intl.DateTimeFormat("en-US", { timeZone: zone }); return zone; } catch { return "Asia/Shanghai"; }
};

type StoredR2 = { endpoint: string; accessKeyId: string; secret: string; bucket: string; prefix: string };
type StoredApiKey = { hash: string; hint: string; createdAt: string };

const hash = (value: string) => createHash("sha256").update(value).digest("hex");

async function readSetting<T>(key: string): Promise<T | null> {
  const rows = await query<{ value: string }>("select value from settings where key = ?", [key]);
  if (!rows[0]) return null;
  try { return JSON.parse(rows[0].value) as T; } catch { return null; }
}

async function writeSetting(key: string, value: unknown): Promise<void> {
  await query("insert into settings(key, value, updated_at) values (?, ?, ?) on conflict(key) do update set value = excluded.value, updated_at = excluded.updated_at", [key, JSON.stringify(value), new Date().toISOString()]);
}

const envR2 = (): R2Config | null => {
  const endpoint = process.env.R2_ENDPOINT_URL;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET_NAME;
  if (!endpoint || !accessKeyId || !secretAccessKey || !bucket) return null;
  return { endpoint, accessKeyId, secretAccessKey, bucket, prefix: (process.env.R2_BACKUP_PREFIX || "hosts-hub").replace(/^\/+|\/+$/g, "") };
};

export async function getR2Config(): Promise<R2Config | null> {
  const stored = await readSetting<StoredR2>("r2");
  if (stored) {
    try { return { endpoint: stored.endpoint, accessKeyId: stored.accessKeyId, secretAccessKey: decryptSecret(stored.secret), bucket: stored.bucket, prefix: stored.prefix }; }
    catch { return null; }
  }
  return envR2();
}

export async function getR2View(): Promise<R2View | null> {
  const stored = await readSetting<StoredR2>("r2");
  if (stored) return { endpoint: stored.endpoint, accessKeyId: stored.accessKeyId, bucket: stored.bucket, prefix: stored.prefix, secretSet: true, source: "database" };
  const env = envR2();
  return env ? { endpoint: env.endpoint, accessKeyId: env.accessKeyId, bucket: env.bucket, prefix: env.prefix, secretSet: true, source: "environment" } : null;
}

function clean(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Response(`请填写 ${field}`, { status: 400 });
  return value.trim();
}

export async function saveR2Config(input: { endpoint?: unknown; accessKeyId?: unknown; secretAccessKey?: unknown; bucket?: unknown; prefix?: unknown }): Promise<void> {
  const endpoint = clean(input.endpoint, "R2 Endpoint");
  if (!/^https?:\/\//.test(endpoint)) throw new Response("R2 Endpoint 必须是 http(s) 地址", { status: 400 });
  const accessKeyId = clean(input.accessKeyId, "Access Key ID");
  const bucket = clean(input.bucket, "Bucket");
  const prefix = typeof input.prefix === "string" && input.prefix.trim() ? input.prefix.trim().replace(/^\/+|\/+$/g, "") : "hosts-hub";
  const existing = await readSetting<StoredR2>("r2");
  const secret = typeof input.secretAccessKey === "string" && input.secretAccessKey.trim()
    ? encryptSecret(input.secretAccessKey.trim())
    : existing?.secret || (envR2() ? encryptSecret(envR2()!.secretAccessKey) : null);
  if (!secret) throw new Response("请填写 Secret Access Key", { status: 400 });
  await writeSetting("r2", { endpoint, accessKeyId, secret, bucket, prefix } satisfies StoredR2);
}

export async function getSchedule(): Promise<Schedule> {
  const stored = await readSetting<Partial<Schedule>>("schedule");
  const days = Array.isArray(stored?.days) ? [...new Set(stored.days.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort((a, b) => a - b) : [];
  return {
    enabled: Boolean(stored?.enabled),
    days: days.length ? days : allDays,
    startTime: typeof stored?.startTime === "string" && timePattern.test(stored.startTime) ? stored.startTime : "00:00",
    endTime: typeof stored?.endTime === "string" && timePattern.test(stored.endTime) ? stored.endTime : "23:59",
    intervalHours: syncIntervals.includes(Number(stored?.intervalHours)) ? Number(stored?.intervalHours) : 0,
    timezone: timezoneOf(stored?.timezone),
    lastRunAt: stored?.lastRunAt && Number.isFinite(Date.parse(stored.lastRunAt)) ? new Date(stored.lastRunAt).toISOString() : null,
  };
}

export async function saveSchedule(input: { enabled?: unknown; days?: unknown; startTime?: unknown; endTime?: unknown; intervalHours?: unknown; timezone?: unknown }): Promise<Schedule> {
  const startTime = typeof input.startTime === "string" && timePattern.test(input.startTime) ? input.startTime : null;
  const endTime = typeof input.endTime === "string" && timePattern.test(input.endTime) ? input.endTime : null;
  if (!startTime || !endTime) throw new Response("备份时间格式无效", { status: 400 });
  if (minutesOf(endTime) < minutesOf(startTime)) throw new Response("当日备份结束时间不能早于首次备份时间", { status: 400 });
  const intervalHours = Number(input.intervalHours);
  if (!syncIntervals.includes(intervalHours)) throw new Response("重复频率无效", { status: 400 });
  const days = Array.isArray(input.days)
    ? [...new Set(input.days.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort((a, b) => a - b)
    : [];
  if (!days.length) throw new Response("请至少选择一个执行日", { status: 400 });
  const current = await getSchedule();
  const next: Schedule = { enabled: Boolean(input.enabled), days, startTime, endTime, intervalHours, timezone: timezoneOf(input.timezone), lastRunAt: current.lastRunAt };
  await writeSetting("schedule", next);
  return next;
}

export async function markSyncRun(at: string): Promise<void> {
  const current = await getSchedule();
  await writeSetting("schedule", { ...current, lastRunAt: at });
}

export async function getApiKeyView(): Promise<ApiKeyView> {
  const stored = await readSetting<StoredApiKey>("api_key");
  return { configured: Boolean(stored), hint: stored?.hint ?? null, createdAt: stored?.createdAt ?? null };
}

export async function rotateApiKey(custom?: unknown): Promise<string> {
  const value = typeof custom === "string" && custom.trim() ? custom.trim() : `hk_${randomBytes(24).toString("base64url")}`;
  if (value.length < 16 || value.length > 200) throw new Response("API key 长度需在 16-200 字符之间", { status: 400 });
  await writeSetting("api_key", { hash: hash(value), hint: value.slice(0, 6) + "…", createdAt: new Date().toISOString() } satisfies StoredApiKey);
  return value;
}

export async function verifyApiKey(value: string): Promise<boolean> {
  const stored = await readSetting<StoredApiKey>("api_key");
  if (!stored || !value) return false;
  const actual = Buffer.from(hash(value), "hex");
  const expected = Buffer.from(stored.hash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
