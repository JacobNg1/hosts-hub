import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test, mock } from "node:test";
for (const key of Object.keys(process.env)) if (/^(R2_|AWS_|GITHUB_CLIENT|CRON_SECRET$)/.test(key)) delete process.env[key];
process.env.TURSO_DATABASE_URL = ":memory:";
delete process.env.TURSO_AUTH_TOKEN;
process.env.AUTH_SECRET = "test-only-secret-32-characters-long-for-hosts-hub";
process.env.GITHUB_ALLOWED_LOGIN = "GeneWang1226";
const { sql } = await import("../lib/db");
const db = sql!;
const { runMigrations } = await import("../lib/migrate");
const repo = await import("../lib/repository");
const { parseHosts } = await import("../lib/hosts");
const auth = await import("../lib/auth");
const hostsApi = await import("../app/api/hosts/route");
const entryApi = await import("../app/api/hosts/entries/route");
const backupApi = await import("../app/api/backup/route");
const migration = await readFile(new URL("../sql/001_init.sql", import.meta.url), "utf8");
await runMigrations(db, migration); await runMigrations(db, migration);
const hasStatus = (code: number) => (error: unknown) => error instanceof Response && error.status === code;

await test("saving history is atomic and rejects stale updates", async () => {
  const first = await repo.commitAndBackup("main", parseHosts("127.0.0.1 localhost"), "test", "tester", 0);
  assert.equal(first.version, 1); assert.equal(first.backupStatus, "disabled");
  await assert.rejects(repo.commitBranch("main", [], "stale", "tester", 0), hasStatus(409));
  await db.executeMultiple("create trigger fail_revision before insert on revisions begin select raise(abort, 'simulated failure'); end;");
  await assert.rejects(repo.commitBranch("main", [], "failure", "tester", 1));
  assert.equal((await repo.getBranch("main"))?.version, 1);
  assert.equal((await repo.listRevisions("main")).length, 1);
  await db.execute("drop trigger fail_revision");
});
await test("draft merge refuses overwriting newer main and uses previewed source", async () => {
  const draft = await repo.createBranch("lab", "main", "tester");
  assert.equal(draft.baseMainVersion, 1);
  assert.equal((await repo.listRevisions("lab")).length, 1);
  await repo.commitBranch("lab", parseHosts("127.0.0.1 localhost\n192.168.1.2 nas"), "draft", "tester", 0);
  await assert.rejects(repo.mergeBranch("lab", "tester", 1, 0), hasStatus(409));
  const merged = await repo.mergeBranch("lab", "tester", 1, 1);
  assert.equal(merged.version, 2);
  await assert.rejects(repo.mergeBranch("lab", "tester", 2, 1), hasStatus(409));
  assert.equal((await repo.getBranch("main"))?.version, 2);
  await assert.rejects(repo.createBranch("Main", "main", "tester"), hasStatus(400));
});
await test("device tokens enforce scopes, expiration, revoke and one-time disclosure", async () => {
  const token = await auth.createDeviceToken("reader", ["read"], null);
  const request = new Request("https://example.test/api/hosts", { headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await auth.requireActor(request, "read")).kind, "device");
  await assert.rejects(auth.requireActor(request, "write"), hasStatus(403));
  const tokens = await auth.listDeviceTokens();
  assert.equal(JSON.stringify(tokens).includes(token), false);
  assert.equal((await hostsApi.GET(request)).status, 200);
  assert.match(await (await hostsApi.GET(new Request(request.url + "?platform=windows", request))).text(), /\r\n/);
  await auth.revokeDeviceToken(tokens[0].id);
  await assert.rejects(auth.requireActor(request), hasStatus(401));
  await assert.rejects(auth.createDeviceToken("expired", ["read"], "2000-01-01"), hasStatus(400));
  const expired = await auth.createDeviceToken("temporary", ["read"], null);
  await db.execute("update device_tokens set expires_at = '2000-01-01T00:00:00.000Z' where label = 'temporary'");
  await assert.rejects(auth.requireActor(new Request(request.url, { headers: { Authorization: `Bearer ${expired}` } })), hasStatus(401));
});
await test("API requires version and bounds document size; append preserves existing content", async () => {
  const token = await auth.createDeviceToken("writer", ["read", "write"], null);
  const make = (url: string, body: string) => new Request(`https://example.test${url}`, { method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": "text/plain" }, body });
  assert.equal((await hostsApi.PUT(make("/api/hosts", "127.0.0.1 localhost"))).status, 400);
  assert.equal((await hostsApi.PUT(make("/api/hosts?version=2", "x".repeat(1024 * 1024 + 1)))).status, 413);
  const added = await entryApi.POST(new Request("https://example.test/api/hosts/entries", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ version: 2, ip: "10.0.0.3", names: ["api.test"], comment: "API" }) }));
  assert.equal(added.status, 201);
  assert.equal((await repo.getBranch("main"))?.document.some((line) => line.kind === "entry" && line.names.includes("nas")), true);
  const before = (await repo.getBranch("main"))!.version;
  const bad = make(`/api/hosts?version=${before}`, JSON.stringify({ document: [{ id: "x", kind: "entry", ip: "127.0.0.1", names: ["test"], comment: "\n10.0.0.1 injected" }] }));
  bad.headers.set("Content-Type", "application/json");
  assert.equal((await hostsApi.PUT(bad)).status, 400);
  assert.equal((await repo.getBranch("main"))?.version, before);
});
await test("OAuth start has matching state, mutable cookie headers and closed allowlist", async () => {
  process.env.GITHUB_CLIENT_ID = "test-client"; process.env.GITHUB_CLIENT_SECRET = "test-secret";
  const response = await auth.startGithubLogin(new Request("https://example.test/api/auth/github"));
  assert.equal(response.status, 302);
  const url = new URL(response.headers.get("location")!);
  assert.ok(url.searchParams.get("state"));
  assert.ok(response.headers.get("set-cookie")?.includes(url.searchParams.get("state")!));
  delete process.env.GITHUB_ALLOWED_LOGIN;
  assert.equal((await auth.startGithubLogin(new Request("https://example.test/api/auth/github"))).status, 503);
  process.env.GITHUB_ALLOWED_LOGIN = "GeneWang1226";
  assert.throws(() => auth.sameOrigin(new Request("https://example.test", { method: "POST", headers: { origin: "https://attacker.test" } })), hasStatus(403));
});
await test("cron refuses unauthenticated access and backup failures preserve revisions", async () => {
  assert.equal((await backupApi.GET(new Request("https://example.test/api/backup"))).status, 401);
  process.env.R2_ENDPOINT_URL = "http://127.0.0.1:1";
  process.env.R2_ACCESS_KEY_ID = "fake"; process.env.R2_SECRET_ACCESS_KEY = "fake"; process.env.R2_BUCKET_NAME = "fake";
  const { S3Client } = await import("@aws-sdk/client-s3");
  const mocked = mock.method(S3Client.prototype, "send", async () => { throw new Error("simulated offline storage"); });
  const previous = (await repo.getBranch("main"))!.version;
  const saved = await repo.commitAndBackup("main", parseHosts("127.0.0.1 localhost"), "offline-backup", "tester", previous);
  assert.equal(saved.backupStatus, "failed");
  assert.equal((await repo.getBranch("main"))?.version, previous + 1);
  assert.equal((await repo.getRevision(saved.id))?.backupStatus, "failed");
  mocked.mock.restore();
  const success = mock.method(S3Client.prototype, "send", async (command: { input: { Body?: string } }) => {
    const payload = JSON.parse(command.input.Body!);
    assert.equal(payload.schemaVersion, 1);
    assert.equal(Object.keys(payload.exports).length, 4);
    return {};
  });
  assert.equal((await repo.saveBackup(saved)).backupStatus, "backed_up");
  success.mock.restore();
});
await test("settings encrypt R2 secrets and API keys are one-way", async () => {
  const settings = await import("../lib/settings");
  await settings.saveR2Config({ endpoint: "https://r2.example.com", accessKeyId: "AK", secretAccessKey: "super-secret", bucket: "bucket", prefix: "backup" });
  const stored = await db.execute("select value from settings where key = 'r2'");
  assert.equal(String(stored.rows[0].value).includes("super-secret"), false);
  assert.equal((await settings.getR2Config())?.secretAccessKey, "super-secret");
  const key = await settings.rotateApiKey("custom-key-1234567890");
  assert.equal(key, "custom-key-1234567890");
  assert.equal(await settings.verifyApiKey("custom-key-1234567890"), true);
  assert.equal(await settings.verifyApiKey("wrong-key"), false);
  assert.equal((await settings.getApiKeyView()).hint, "custom…");
});
await test("public hosts API requires key and returns timestamps", async () => {
  const publicApi = await import("../app/api/public/hosts/route");
  assert.equal((await publicApi.GET(new Request("https://example.test/api/public/hosts?key=wrong"))).status, 401);
  const response = await publicApi.GET(new Request("https://example.test/api/public/hosts?key=custom-key-1234567890"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-hosts-version"), String((await repo.getBranch("main"))!.version));
  assert.ok(response.headers.get("x-hosts-updated-at"));
  assert.ok(response.headers.get("x-hosts-server-time"));
  assert.match(await response.text(), /127\.0\.0\.1/);
});
await test("scheduled sync honours window, weekdays and interval", async () => {
  const settings = await import("../lib/settings");
  const sync = await import("../lib/sync");
  const scheduleModule = await import("../lib/schedule");
  const allDays = [0, 1, 2, 3, 4, 5, 6];
  await settings.saveSchedule({ enabled: false, days: allDays, startTime: "00:00", endTime: "23:59", intervalHours: 0, timezone: "UTC" });
  assert.equal((await sync.runScheduledSync()).skipped, "disabled");
  const now = Date.UTC(2026, 11, 4, 12, 0);
  const base = { enabled: true, days: [5], startTime: "00:00", endTime: "23:59", intervalHours: 0, timezone: "UTC", lastRunAt: null };
  assert.equal(scheduleModule.syncDue(base, now).due, true);
  assert.equal(scheduleModule.syncDue({ ...base, days: [1] }, now).reason, "not-scheduled-day");
  assert.equal(scheduleModule.syncDue({ ...base, startTime: "13:00" }, now).reason, "before-window");
  assert.equal(scheduleModule.syncDue({ ...base, startTime: "00:00", endTime: "11:00" }, now).reason, "after-window");
  assert.equal(scheduleModule.syncDue({ ...base, lastRunAt: new Date(now).toISOString() }, now).reason, "already-ran");
  assert.equal(scheduleModule.syncDue({ ...base, intervalHours: 1 }, Date.UTC(2026, 11, 4, 12, 30)).slot, Date.UTC(2026, 11, 4, 12, 0));
  await settings.saveSchedule({ enabled: true, days: allDays, startTime: "00:00", endTime: "23:59", intervalHours: 0, timezone: "UTC" });
  const { S3Client } = await import("@aws-sdk/client-s3");
  const mocked = mock.method(S3Client.prototype, "send", async () => ({}));
  const first = await sync.runScheduledSync();
  assert.equal(first.ok, true);
  assert.match(first.key || "", /\/snapshots\/main\//);
  assert.equal((await sync.runScheduledSync()).skipped, "already-ran");
  mocked.mock.restore();
});
await test("hosts API exposes the last modified time and public API answers 304", async () => {
  const token = await auth.createDeviceToken("time-reader", ["read"], null);
  const headers = { Authorization: `Bearer ${token}` };
  const branch = (await repo.getBranch("main"))!;

  const json = await (await hostsApi.GET(new Request("https://example.test/api/hosts?format=json", { headers }))).json() as { updatedAt: string };
  assert.equal(json.updatedAt, branch.updatedAt);

  const text = await hostsApi.GET(new Request("https://example.test/api/hosts", { headers }));
  assert.equal(text.headers.get("x-hosts-updated-at"), branch.updatedAt);
  assert.ok(text.headers.get("last-modified"));

  const publicApi = await import("../app/api/public/hosts/route");
  const fresh = await publicApi.GET(new Request("https://example.test/api/public/hosts?key=custom-key-1234567890"));
  assert.equal(fresh.status, 200);
  assert.equal(fresh.headers.get("x-hosts-branch"), "main");

  const notModified = await publicApi.GET(new Request("https://example.test/api/public/hosts?key=custom-key-1234567890", { headers: { "If-Modified-Since": fresh.headers.get("last-modified")! } }));
  assert.equal(notModified.status, 304);
  assert.equal(await notModified.text(), "");

  const stale = new Date(Date.parse(branch.updatedAt) - 60_000).toUTCString();
  assert.equal((await publicApi.GET(new Request("https://example.test/api/public/hosts?key=custom-key-1234567890", { headers: { "If-Modified-Since": stale } }))).status, 200);
  assert.equal((await publicApi.GET(new Request("https://example.test/api/public/hosts?key=custom-key-1234567890&branch=lab"))).status, 200);
});
await test("Windows script pulls the selected branch and applies it", async () => {
  const { buildApplyScript } = await import("../lib/windows-script");
  const script = buildApplyScript({ origin: "https://hosts.example.com", branch: "lab" });
  assert.match(script, /set "branch=lab"/);
  assert.match(script, /https:\/\/hosts\.example\.com\/api\/public\/hosts\?branch=lab&platform=windows/);
  assert.match(script, /mklink/);
  assert.match(script, /ipconfig \/flushdns/);
  assert.match(script, /If-Modified-Since/);
  assert.equal(script.includes("\r\n"), true);
  assert.equal(/r2|cloudflare|upload/i.test(script), false);
  assert.notEqual(script.charCodeAt(0), 0xfeff);

  const token = await auth.createDeviceToken("script-reader", ["read"], null);
  const route = await import("../app/api/export/windows/route");
  const response = await route.GET(new Request("https://example.test/api/export/windows?branch=lab", { headers: { Authorization: `Bearer ${token}` } }));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-disposition") || "", /apply-hosts\.bat/);
  assert.match(await response.text(), /branch=lab/);
  assert.equal((await route.GET(new Request("https://example.test/api/export/windows?branch=missing", { headers: { Authorization: `Bearer ${token}` } }))).status, 404);
});
await db.close();
