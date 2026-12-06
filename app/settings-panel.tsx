"use client";

import { useEffect, useState } from "react";
import type { Schedule } from "@/lib/types";

type R2View = { endpoint: string; accessKeyId: string; bucket: string; prefix: string; secretSet: boolean; source: "database" | "environment" };
type ApiKeyView = { configured: boolean; hint: string | null; createdAt: string | null };

const intervals = [0, 0.5, 1, 2, 4, 6, 12];
const dayLabels = ["日", "一", "二", "三", "四", "五", "六"];
const allDays = [0, 1, 2, 3, 4, 5, 6];

async function request(path: string, options?: RequestInit) {
  const response = await fetch(path, { cache: "no-store", ...options });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "请求失败");
  return body;
}
const jsonRequest = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export default function SettingsPanel({ section }: { section: "backup" | "api" }) {
  const [r2, setR2] = useState({ endpoint: "", accessKeyId: "", secretAccessKey: "", bucket: "", prefix: "hosts-hub" });
  const [r2View, setR2View] = useState<R2View | null>(null);
  const [schedule, setSchedule] = useState<Schedule>({ enabled: false, days: allDays, startTime: "00:00", endTime: "23:59", intervalHours: 0, timezone: "Asia/Shanghai", lastRunAt: null });
  const [apiKey, setApiKey] = useState<ApiKeyView>({ configured: false, hint: null, createdAt: null });
  const [customKey, setCustomKey] = useState("");
  const [newKey, setNewKey] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    request("/api/settings").then((data) => {
      setR2View(data.r2);
      setSchedule(data.schedule);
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
    const data = await request("/api/settings", jsonRequest("PUT", { schedule: { enabled: schedule.enabled, days: schedule.days, startTime: schedule.startTime, endTime: schedule.endTime, intervalHours: schedule.intervalHours, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } }));
    setSchedule(data.schedule);
    setStatus("备份时间已保存。");
  });

  const rotate = () => run(async () => {
    if (!window.confirm("重新生成后旧 key 立即失效，继续吗？")) return;
    const data = await request("/api/settings", jsonRequest("POST", { action: "rotate-api-key", key: customKey }));
    setNewKey(data.key); setApiKey(data); setCustomKey("");
    setStatus("API key 已更新，请立即保存。");
  });

  const syncNow = () => run(async () => {
    const data = await request("/api/sync", { method: "POST" });
    setStatus(data.ok ? "已同步 · " + new Date(data.at).toLocaleString() : "已跳过：" + data.skipped);
  });

  const toggleDay = (day: number) => setSchedule((current) => ({
    ...current,
    days: current.days.includes(day) ? current.days.filter((item) => item !== day) : [...current.days, day].sort((a, b) => a - b),
  }));
  const everyDay = schedule.days.length === 7;

  return (
    <div className="tab-body">
      {section === "backup" ? (
        <>
          <div className="section-label">R2 存储<span>{r2View ? (r2View.source === "database" ? "网页配置" : "环境变量") : "未配置"}</span></div>
          <div className="field-grid">
            <label className="field field-wide"><span>R2 Endpoint</span><input aria-label="R2 Endpoint" placeholder="https://<账户ID>.r2.cloudflarestorage.com" value={r2.endpoint} onChange={(event) => setR2({ ...r2, endpoint: event.target.value })} /></label>
            <label className="field"><span>Access Key ID</span><input aria-label="Access Key ID" placeholder="Access Key ID" value={r2.accessKeyId} onChange={(event) => setR2({ ...r2, accessKeyId: event.target.value })} /></label>
            <label className="field"><span>Secret Access Key</span><input aria-label="Secret Access Key" type="password" placeholder={r2View?.secretSet ? "已保存，留空不修改" : "Secret Access Key"} value={r2.secretAccessKey} onChange={(event) => setR2({ ...r2, secretAccessKey: event.target.value })} /></label>
            <label className="field"><span>Bucket</span><input aria-label="Bucket" placeholder="Bucket" value={r2.bucket} onChange={(event) => setR2({ ...r2, bucket: event.target.value })} /></label>
            <label className="field"><span>备份前缀</span><input aria-label="备份前缀" placeholder="默认 hosts-hub" value={r2.prefix} onChange={(event) => setR2({ ...r2, prefix: event.target.value })} /></label>
            <div className="field field-actions"><button className="button" disabled={busy} onClick={() => void saveR2()}>保存 R2 配置</button></div>
          </div>

          <div className="section-label section-gap">备份时间<span>{schedule.lastRunAt ? "上次同步 " + new Date(schedule.lastRunAt).toLocaleString() : "尚未同步"}</span></div>
          <div className="setting-list">
            <label className="setting-row"><span>备份方式</span><select value={schedule.enabled ? "on" : "off"} onChange={(event) => setSchedule({ ...schedule, enabled: event.target.value === "on" })}><option value="off">不自动备份</option><option value="on">定时自动备份</option></select></label>
            <div className="setting-row"><span>执行日</span><span className="muted">{everyDay ? "每天" : schedule.days.length ? schedule.days.map((day) => "周" + dayLabels[day]).join(" ") : "未选择"}</span></div>
            <div className={"day-picker" + (everyDay ? " all" : "")}>
              <button type="button" className={everyDay ? "active" : ""} onClick={() => setSchedule({ ...schedule, days: everyDay ? [] : allDays })}>每天</button>
              {dayLabels.map((label, day) => <button type="button" key={day} className={schedule.days.includes(day) ? "active" : ""} onClick={() => toggleDay(day)}>{label}</button>)}
            </div>
            <label className="setting-row"><span>当日首次备份时间</span><input aria-label="当日首次备份时间" type="time" value={schedule.startTime} onChange={(event) => setSchedule({ ...schedule, startTime: event.target.value })} /></label>
            <label className="setting-row"><span>重复频率</span><select aria-label="重复频率" value={schedule.intervalHours} onChange={(event) => setSchedule({ ...schedule, intervalHours: Number(event.target.value) })}>{intervals.map((hours) => <option key={hours} value={hours}>{hours === 0 ? "不重复" : "每 " + hours + " 小时"}</option>)}</select></label>
            <label className="setting-row"><span>当日备份结束时间</span><input aria-label="当日备份结束时间" type="time" value={schedule.endTime} onChange={(event) => setSchedule({ ...schedule, endTime: event.target.value })} /></label>
            <div className="setting-actions">
              <button className="button" disabled={busy} onClick={() => void saveSchedule()}>保存备份时间</button>
              <button className="button" disabled={busy} onClick={() => void syncNow()}>立即同步一次</button>
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="section-label">公开读取 API<span>{apiKey.configured ? "已配置 " + apiKey.hint : "未配置"}</span></div>
          <div className="setting-list">
            <label className="setting-row"><span>自定义 key</span><input aria-label="自定义 key" placeholder="留空自动生成" value={customKey} onChange={(event) => setCustomKey(event.target.value)} /></label>
            <div className="setting-actions"><button className="button" disabled={busy} onClick={() => void rotate()}>生成 / 更换 key</button></div>
          </div>
          {newKey ? <div className="token-result">
            <strong>请立即保存，关闭后不再显示</strong>
            <div className="token-value">{newKey}</div>
            <button className="button" onClick={() => setNewKey("")}>我已保存，隐藏</button>
          </div> : null}
          <p className="muted">读取地址：/api/public/hosts 带上 key 参数即可，可加 platform=windows。响应头返回版本、更新时间和服务器时间。</p>
        </>
      )}
      <div className="status" role="status">{busy ? "正在处理…" : status || "R2 配置保存在数据库，Secret 使用 AUTH_SECRET 加密。"}</div>
    </div>
  );
}
