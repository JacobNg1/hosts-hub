"use client";

import { useEffect, useState } from "react";

type R2View = { endpoint: string; accessKeyId: string; bucket: string; prefix: string; secretSet: boolean; source: "database" | "environment" };
type Schedule = { enabled: boolean; startAt: string; intervalHours: number; lastRunAt: string | null };
type ApiKeyView = { configured: boolean; hint: string | null; createdAt: string | null };

const intervals = [0.5, 1, 2, 4, 6, 12];
const localInput = (iso: string) => {
  const date = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

async function request(path: string, options?: RequestInit) {
  const response = await fetch(path, { cache: "no-store", ...options });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "请求失败");
  return body;
}
const jsonRequest = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export default function SettingsPanel() {
  const [r2, setR2] = useState({ endpoint: "", accessKeyId: "", secretAccessKey: "", bucket: "", prefix: "hosts-hub" });
  const [r2View, setR2View] = useState<R2View | null>(null);
  const [schedule, setSchedule] = useState<Schedule>({ enabled: false, startAt: localInput(new Date().toISOString()), intervalHours: 1, lastRunAt: null });
  const [apiKey, setApiKey] = useState<ApiKeyView>({ configured: false, hint: null, createdAt: null });
  const [customKey, setCustomKey] = useState("");
  const [newKey, setNewKey] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    request("/api/settings").then((data) => {
      setR2View(data.r2);
      setSchedule({ enabled: data.schedule.enabled, startAt: localInput(data.schedule.startAt), intervalHours: data.schedule.intervalHours, lastRunAt: data.schedule.lastRunAt });
      setApiKey(data.apiKey);
      if (data.r2) setR2({ endpoint: data.r2.endpoint, accessKeyId: data.r2.accessKeyId, secretAccessKey: "", bucket: data.r2.bucket, prefix: data.r2.prefix });
    }).catch((error) => setStatus(error instanceof Error ? error.message : "设置读取失败"));
  }, []);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try { await action(); }
    catch (error) { setStatus(error instanceof Error ? error.message : "请求失败"); }
    finally { setBusy(false); }
  }

  const saveR2 = () => run(async () => {
    const data = await request("/api/settings", jsonRequest("PUT", { r2 }));
    setR2View(data.r2);
    setR2((current) => ({ ...current, secretAccessKey: "" }));
    setStatus("R2 配置已保存。");
  });

  const saveSchedule = () => run(async () => {
    const data = await request("/api/settings", jsonRequest("PUT", { schedule: { enabled: schedule.enabled, startAt: new Date(schedule.startAt).toISOString(), intervalHours: schedule.intervalHours } }));
    setSchedule({ ...data.schedule, startAt: localInput(data.schedule.startAt) });
    setStatus("同步周期已保存。");
  });

  const rotate = () => run(async () => {
    if (!window.confirm("重新生成后旧 key 立即失效，继续吗？")) return;
    const data = await request("/api/settings", jsonRequest("POST", { action: "rotate-api-key", key: customKey }));
    setNewKey(data.key); setApiKey(data); setCustomKey("");
    setStatus("API key 已更新，请立即保存。");
  });

  const syncNow = () => run(async () => {
    const data = await request("/api/sync", { method: "POST" });
    setStatus(data.ok ? `已同步 · ${new Date(data.at).toLocaleString()}` : `已跳过：${data.skipped}`);
  });

  return <div className="panel history">
    <div className="panel-head"><h3>R2 与定时同步</h3><span>{r2View ? (r2View.source === "database" ? "网页配置" : "环境变量") : "R2 未配置"}</span></div>
    <div className="token-form">
      <input aria-label="R2 Endpoint" placeholder="R2 Endpoint，如 https://<账户ID>.r2.cloudflarestorage.com" value={r2.endpoint} onChange={(event) => setR2({ ...r2, endpoint: event.target.value })}/>
      <input aria-label="Access Key ID" placeholder="Access Key ID" value={r2.accessKeyId} onChange={(event) => setR2({ ...r2, accessKeyId: event.target.value })}/>
      <input aria-label="Secret Access Key" type="password" placeholder={r2View?.secretSet ? "Secret 已保存，留空不修改" : "Secret Access Key"} value={r2.secretAccessKey} onChange={(event) => setR2({ ...r2, secretAccessKey: event.target.value })}/>
      <input aria-label="Bucket" placeholder="Bucket" value={r2.bucket} onChange={(event) => setR2({ ...r2, bucket: event.target.value })}/>
      <input aria-label="备份前缀" placeholder="备份前缀，默认 hosts-hub" value={r2.prefix} onChange={(event) => setR2({ ...r2, prefix: event.target.value })}/>
      <button className="button" disabled={busy} onClick={() => void saveR2()}>保存 R2 配置</button>
    </div>

    <div className="panel-head" style={{ marginTop: 22 }}><h3>同步周期</h3><span>{schedule.lastRunAt ? `上次同步 ${new Date(schedule.lastRunAt).toLocaleString()}` : "尚未同步"}</span></div>
    <div className="token-form">
      <label className="history-row"><span>启用定时备份到 R2</span><input type="checkbox" checked={schedule.enabled} onChange={(event) => setSchedule({ ...schedule, enabled: event.target.checked })}/></label>
      <input aria-label="开始时间" type="datetime-local" value={schedule.startAt} onChange={(event) => setSchedule({ ...schedule, startAt: event.target.value })}/>
      <select aria-label="同步间隔" value={schedule.intervalHours} onChange={(event) => setSchedule({ ...schedule, intervalHours: Number(event.target.value) })}>
        {intervals.map((hours) => <option key={hours} value={hours}>每 {hours} 小时</option>)}
      </select>
      <button className="button" disabled={busy} onClick={() => void saveSchedule()}>保存周期</button>
      <button className="button" disabled={busy} onClick={() => void syncNow()}>立即同步一次</button>
    </div>

    <div className="panel-head" style={{ marginTop: 22 }}><h3>公开读取 API</h3><span>{apiKey.configured ? `已配置 ${apiKey.hint}` : "未配置"}</span></div>
    <div className="token-form">
      <input aria-label="自定义 key" placeholder="自定义 key（留空自动生成）" value={customKey} onChange={(event) => setCustomKey(event.target.value)}/>
      <button className="button" disabled={busy} onClick={() => void rotate()}>生成 / 更换 key</button>
    </div>
    {newKey && <div className="token-result"><strong>请立即保存，关闭后不再显示</strong><code>{newKey}</code><button className="button" onClick={() => setNewKey("")}>我已保存，隐藏</button></div>}
    <p className="muted">读取地址：<code>/api/public/hosts?key=你的key</code>，可加 <code>&amp;platform=windows</code>。响应头返回版本、更新时间和服务器时间。</p>
    <div className="status" role="status">{busy ? "正在处理…" : status || "R2 配置保存在数据库，Secret 使用 AUTH_SECRET 加密。"}</div>
  </div>;
}
