import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { chromium } from "@playwright/test";

const branch = { name: "main", document: [{ id: "1", kind: "entry", ip: "127.0.0.1", names: ["localhost"] }], version: 1, baseMainVersion: 0, baseRevisionId: null, createdBy: "tester", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
const bundle = await build({ stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import Dashboard from './app/dashboard'; createRoot(document.getElementById('root')).render(<Dashboard actor="test-user" initialBranches={[${JSON.stringify(branch)}]} initialMain={${JSON.stringify(branch)}}/>);`, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false, jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' } });
const css = await readFile("app/globals.css", "utf8");
const server = createServer((request, response) => {
  response.setHeader("Content-Type", request.url === "/app.js" ? "text/javascript" : "text/html; charset=utf-8");
  response.end(request.url === "/app.js" ? bundle.outputFiles[0].text : `<!doctype html><html lang="zh-CN"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script src="/app.js"></script></html>`);
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address(); if (!address || typeof address === "string") throw new Error("test server failed");
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1050 } });
  const errors: string[] = []; page.on("pageerror", (error) => errors.push(error.message));
  const branches = [branch]; let tokens: object[] = []; let saveBody = ""; let rejectSave = false;
  await page.route("**/api/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    let body: object = {};
    if (path === "/api/history") body = { revisions: [] };
    else if (path === "/api/hosts") {
      if (request.method() === "PUT") { saveBody = request.postData() || ""; if (rejectSave) return route.fulfill({ status: 409, json: { error: "版本冲突，请刷新" } }); branches[0].version++; body = { version: branches[0].version, backupStatus: "disabled" }; }
      else { const name = new URL(request.url()).searchParams.get("branch") || "main"; body = branches.find((item) => item.name === name)!; }
    } else if (path === "/api/hosts/normalize") body = { content: "127.0.0.1\tlocalhost\n10.0.0.2\tnas\n", warnings: [] };
    else if (path === "/api/branches") {
      if (request.method() === "POST") { const input = request.postDataJSON(); const created = { ...branch, name: input.name, version: 0 }; branches.push(created); body = { branch: created }; }
      else body = { branches };
    } else if (path === "/api/device-tokens") {
      if (request.method() === "POST") { tokens = [{ id: "test-device", label: "laptop", scopes: ["read"], expiresAt: null }]; body = { token: "hh_test_one_time_token" }; }
      else body = { tokens };
    } else if (path.startsWith("/api/device-tokens/")) { tokens = []; body = { ok: true }; }
    else if (path === "/api/settings") body = { r2: null, schedule: { enabled: false, days: [0, 1, 2, 3, 4, 5, 6], startTime: "00:00", endTime: "23:59", intervalHours: 0, timezone: "Asia/Shanghai", lastRunAt: null }, apiKey: { configured: false, hint: null, createdAt: null } };
    else if (path === "/api/sync") body = { ok: true, at: new Date().toISOString() };
    else throw new Error(`Unexpected API: ${path}`);
    await route.fulfill({ json: body });
  });
  await page.goto(`http://127.0.0.1:${address.port}`);
  await page.getByRole("heading", { name: "统一维护一份 hosts" }).waitFor();
  await page.getByLabel("IP 地址").fill("10.0.0.2"); await page.getByLabel("域名", { exact: true }).fill("nas");
  await page.getByRole("button", { name: "添加到编辑区" }).click();
  assert.match(await page.getByLabel("hosts 编辑器").inputValue(), /nas/);
  await page.getByRole("button", { name: "保存并备份" }).click();
  await page.getByRole("status").filter({ hasText: "已保存" }).waitFor(); assert.match(saveBody, /nas/);
  rejectSave = true; await page.getByLabel("hosts 编辑器").fill("10.0.0.9 keep-unsaved");
  await page.getByRole("button", { name: "保存并备份" }).click();
  await page.getByRole("status").filter({ hasText: "版本冲突" }).waitFor();
  assert.equal(await page.getByLabel("hosts 编辑器").inputValue(), "10.0.0.9 keep-unsaved");
  rejectSave = false;
  page.on("dialog", (dialog) => dialog.accept());
  await page.locator('input[type="file"]').setInputFiles({ name: "hosts", mimeType: "text/plain", buffer: Buffer.from("10.0.0.2 nas") });
  // The upload may ask about unsaved edits; use the editor for the remaining checks.
  await page.getByRole("tab", { name: "设备权限" }).click();
  await page.getByLabel("设备名称").fill("laptop"); await page.getByRole("button", { name: "创建设备令牌" }).click();
  await page.getByText("hh_test_one_time_token").waitFor();
  await page.getByRole("button", { name: "我已保存，隐藏令牌" }).click(); assert.equal(await page.getByText("hh_test_one_time_token").count(), 0);
  await page.getByRole("button", { name: "撤销", exact: true }).click(); await page.getByText("laptop · read").waitFor({ state: "detached" });
  await page.screenshot({ path: "/tmp/hosts-hub-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "mobile layout overflows");
  await page.screenshot({ path: "/tmp/hosts-hub-mobile.png", fullPage: true });
  assert.deepEqual(errors, []); console.log("Browser component checks passed: edit, save, conflict, tokens, desktop/mobile");
} finally { await browser.close(); server.close(); }
