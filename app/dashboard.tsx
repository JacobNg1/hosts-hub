"use client";

import { useEffect, useRef, useState } from "react";
import type { Branch, HostLine, Revision } from "@/lib/types";
import SettingsPanel from "./settings-panel";

type Device = { id: string; label: string; scopes: string[]; expiresAt: string | null };
const textOf = (document: HostLine[]) => document.map((line) => line.kind === "entry" ? `${line.ip}\t${line.names.join(" ")}${line.comment ? ` ${line.comment}` : ""}` : line.raw).join("\n").trimEnd() + "\n";
const backupLabel = (status: string) => ({ backed_up: "已备份", disabled: "R2 未配置", failed: "备份失败，可重试", pending: "待备份" }[status] || status);

async function api(path: string, options?: RequestInit) {
  const response = await fetch(path, { cache: "no-store", ...options });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "请求失败");
  return body;
}
const post = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export default function Dashboard({ actor, initialBranches, initialMain }: { actor: string; initialBranches: Branch[]; initialMain: Branch | null }) {
  const [branches, setBranches] = useState(initialBranches);
  const [branchName, setBranchName] = useState("main");
  const [document, setDocument] = useState(textOf(initialMain?.document || []));
  const [savedText, setSavedText] = useState(document);
  const [version, setVersion] = useState(initialMain?.version || 0);
  const [updatedAt, setUpdatedAt] = useState(initialMain?.updatedAt || "");
  const [history, setHistory] = useState<Revision[]>([]);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [newBranch, setNewBranch] = useState("");
  const [entry, setEntry] = useState({ ip: "", names: "", comment: "" });
  const [mergePreview, setMergePreview] = useState<{ main: string; draft: string; mainVersion: number; sourceVersion: number } | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [tokenLabel, setTokenLabel] = useState("");
  const [tokenScope, setTokenScope] = useState("read");
  const [tokenDays, setTokenDays] = useState(30);
  const [newToken, setNewToken] = useState("");
  const dirty = document !== savedText;

  async function run(action: () => Promise<void>) {
    if (running.current) return;
    running.current = true; setBusy(true);
    try { await action(); } catch (error) { setStatus(error instanceof Error ? error.message : "网络请求失败，请重试"); }
    finally { running.current = false; setBusy(false); }
  }
  async function refresh(name = branchName) {
    const [hosts, revisions, all] = await Promise.all([
      api(`/api/hosts?branch=${encodeURIComponent(name)}&format=json`),
      api(`/api/history?branch=${encodeURIComponent(name)}`), api("/api/branches"),
    ]);
    const text = textOf(hosts.document);
    setBranchName(name); setDocument(text); setSavedText(text); setVersion(hosts.version); setUpdatedAt(hosts.updatedAt || "");
    setHistory(revisions.revisions); setBranches(all.branches); setMergePreview(null);
  }
  useEffect(() => {
    api("/api/history?branch=main").then((data) => setHistory(data.revisions)).catch(() => setStatus("历史读取失败，请刷新"));
    api("/api/device-tokens").then((data) => setDevices(data.tokens)).catch(() => setStatus("设备列表读取失败，请刷新"));
  }, []);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty) event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function canDiscard() { return !dirty || window.confirm("有尚未保存的修改，确认放弃吗？"); }

  async function save() {
    const result = await api(`/api/hosts?branch=${encodeURIComponent(branchName)}&version=${version}`, { method: "PUT", headers: { "Content-Type": "text/plain; charset=utf-8" }, body: document });
    await refresh(); setStatus(`已保存 v${result.version} · ${backupLabel(result.backupStatus)}`);
  }
  async function normalize() {
    const result = await api("/api/hosts/normalize", { method: "POST", headers: { "Content-Type": "text/plain" }, body: document });
    setDocument(result.content); setStatus(["已统一格式并去除重复映射，保存后生效。", ...result.warnings].join(" "));
  }
  async function previewMerge() {
    if (dirty) { setStatus("请先保存草稿，再比较合并。"); return; }
    const [main, draft] = await Promise.all([api("/api/hosts?format=json"), api(`/api/hosts?branch=${encodeURIComponent(branchName)}&format=json`)]);
    setMergePreview({ main: textOf(main.document), draft: textOf(draft.document), mainVersion: main.version, sourceVersion: draft.version });
  }
  async function merge() {
    if (!mergePreview || !window.confirm(`将 ${branchName} 发布到 main？`)) return;
    const result = await api(`/api/branches/${encodeURIComponent(branchName)}/merge`, post({ version: mergePreview.mainVersion, sourceVersion: mergePreview.sourceVersion }));
    await refresh("main"); setStatus(`已发布 main v${result.version} · ${backupLabel(result.backupStatus)}`);
  }
  async function upload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; if (!file) return;
    event.target.value = "";
    if (file.size > 1024 * 1024) { setStatus("hosts 文件不能超过 1 MiB"); return; }
    if (!canDiscard()) return;
    setDocument(await file.text()); setStatus(`已载入 ${file.name}，保存后生效。`);
  }
  function appendEntry() {
    if (!entry.ip.trim() || !entry.names.trim() || /[\r\n]/.test(entry.comment)) { setStatus("请填写 IP 和域名，注释不能换行。"); return; }
    setDocument(document.trimEnd() + `\n${entry.ip.trim()}\t${entry.names.trim()}${entry.comment ? ` # ${entry.comment.replace(/^#\s*/, "")}` : ""}\n`);
    setEntry({ ip: "", names: "", comment: "" }); setStatus("条目已加入编辑区，保存后生效。");
  }
  async function createBranch() {
    if (!canDiscard()) return;
    const result = await api("/api/branches", post({ name: newBranch, from: branchName }));
    setNewBranch(""); await refresh(result.branch.name); setStatus("草稿分支已创建。");
  }
  async function restore(revision: Revision) {
    if (!canDiscard() || !window.confirm(`恢复到 v${revision.version}？会新增一条历史记录。`)) return;
    const result = await api(`/api/history/${revision.id}/restore`, post({ version }));
    await refresh(); setStatus(`已恢复为新版本 v${result.version} · ${backupLabel(result.backupStatus)}`);
  }
  async function retry(revisionId?: string) {
    await api("/api/backup", post({ revisionId }));
    const result = await api(`/api/history?branch=${encodeURIComponent(branchName)}`);
    setHistory(result.revisions); setStatus("备份重试已完成，请查看各版本状态。");
  }
  async function createToken() {
    const result = await api("/api/device-tokens", post({ label: tokenLabel, scopes: tokenScope === "write" ? ["read", "write"] : ["read"], expiresAt: new Date(Date.now() + tokenDays * 86400000).toISOString() }));
    setNewToken(result.token); setTokenLabel(""); setDevices((await api("/api/device-tokens")).tokens);
  }
  async function revoke(id: string) {
    if (!window.confirm("撤销后该设备立即失去访问权限，继续吗？")) return;
    await api(`/api/device-tokens/${id}`, { method: "DELETE" }); setDevices((await api("/api/device-tokens")).tokens);
  }
  const rows = document.split(/\r?\n/).filter((line) => line.trim() && !line.trimStart().startsWith("#"));

  return <main className="shell">
    <header className="topbar"><div className="brand"><span className="brand-mark" aria-hidden="true">H</span><div><span className="eyebrow">HOSTS HUB</span><h1>统一维护一份 hosts</h1></div></div><div className="user-chip">{actor}<form action="/api/auth/logout" method="post"><button className="link-button">退出</button></form></div></header>
    <fieldset disabled={busy} className="workspace">
      <aside className="sidebar"><div className="side-title">分支</div>
        {branches.map((branch) => <button key={branch.name} className={`branch-button ${branch.name === branchName ? "active" : ""}`} onClick={() => { if (canDiscard()) void run(() => refresh(branch.name)); }}><span>{branch.name === "main" ? "◆" : "◇"} {branch.name}</span><small>v{branch.version}</small></button>)}
        <div className="new-branch"><input aria-label="新分支名" value={newBranch} onChange={(event) => setNewBranch(event.target.value)} placeholder="新分支名"/><button className="button" onClick={() => run(createBranch)}>创建</button></div>
        <div className="side-title spaced">下载已保存版本</div>
        {["linux", "windows", "mac", "bsd"].map((platform) => <a className="download-link" key={platform} href={`/api/hosts?branch=${encodeURIComponent(branchName)}&platform=${platform}`}>{({ linux: "Linux", windows: "Windows", mac: "macOS", bsd: "BSD" } as Record<string, string>)[platform]} hosts</a>)}
        <a className="download-link" href={`/api/export/windows?branch=${encodeURIComponent(branchName)}`}>Windows 一键脚本（.bat）</a>
      </aside>
      <section className="content"><div className="content-head"><div><span className="eyebrow">{branchName === "main" ? "PUBLISHED" : "DRAFT"}</span><h2>{branchName}<span className="version-chip">v{version}</span>{dirty && <small>未保存</small>}</h2><small className="muted">{updatedAt ? `更新于 ${new Date(updatedAt).toLocaleString()}` : "尚未保存"}</small></div><div className="actions"><label className="button upload">上传 hosts<input type="file" hidden onChange={(event) => run(() => upload(event))}/></label><button className="button" onClick={() => run(normalize)}>整理格式</button><button className="button primary" onClick={() => run(save)}>保存并备份</button>{branchName !== "main" && <button className="button" onClick={() => run(previewMerge)}>比较并合并</button>}</div></div>
        <div className="status" role="status">{busy ? "正在处理…" : status || "main 为正式版本。草稿需比较确认后发布；每次保存会记录历史。"}</div>
        <div className="editor-grid"><div className="panel"><div className="panel-head"><h3>原始文件</h3><span>v{version}</span></div><textarea aria-label="hosts 编辑器" className="editor" value={document} onChange={(event) => { setDocument(event.target.value); setMergePreview(null); }} spellCheck={false}/></div>
          <div className="panel"><div className="panel-head"><h3>条目预览</h3><span>{rows.length} 行</span></div><div className="entry-list">{rows.map((line, index) => <div className="entry-row" key={index}><code>{line.split(/\s+/)[0]}</code><span>{line.trim().split(/\s+/).slice(1).join(" ")}</span></div>)}{!rows.length && <p className="muted">上传文件或添加条目开始维护。</p>}</div>
            <div className="add-entry"><input aria-label="IP 地址" placeholder="IP 地址" value={entry.ip} onChange={(event) => setEntry({ ...entry, ip: event.target.value })}/><input aria-label="域名" placeholder="域名，可空格分隔" value={entry.names} onChange={(event) => setEntry({ ...entry, names: event.target.value })}/><input aria-label="注释" placeholder="注释（可选）" value={entry.comment} onChange={(event) => setEntry({ ...entry, comment: event.target.value })}/><button className="button" onClick={appendEntry}>添加到编辑区</button></div>
          </div></div>
        {mergePreview && <div className="panel history"><div className="panel-head"><h3>发布差异</h3><button className="button primary" onClick={() => run(merge)}>确认发布到 main</button></div><div className="editor-grid"><div><h4>当前 main · v{mergePreview.mainVersion}</h4><pre className="diff old">{mergePreview.main}</pre></div><div><h4>草稿 · v{mergePreview.sourceVersion}</h4><pre className="diff new">{mergePreview.draft}</pre></div></div></div>}
        <div className="panel history"><div className="panel-head"><h3>历史记录 · 最近 100 个版本</h3><button className="link-button" onClick={() => run(() => retry())}>重试未完成备份</button></div>{history.map((revision) => <div className="history-row" key={revision.id}><span><strong>v{revision.version}</strong> {revision.action} · {revision.actor}</span><span><small>{backupLabel(revision.backupStatus)} · {new Date(revision.createdAt).toLocaleString()}</small> <button className="link-button" onClick={() => run(() => restore(revision))}>恢复</button>{revision.backupStatus !== "backed_up" && <button className="link-button" onClick={() => run(() => retry(revision.id))}>重试备份</button>}</span></div>)}{!history.length && <p className="muted">首次保存后自动记录。</p>}</div>
        <div className="panel history"><div className="panel-head"><h3>设备权限</h3><span>默认只读，令牌可随时撤销</span></div><div className="field-grid"><label className="field"><span>设备名称</span><input aria-label="设备名称" placeholder="例如 laptop" value={tokenLabel} onChange={(event) => setTokenLabel(event.target.value)}/></label><label className="field"><span>设备权限</span><select aria-label="设备权限" value={tokenScope} onChange={(event) => setTokenScope(event.target.value)}><option value="read">只读下载</option><option value="write">读取和更新 hosts</option></select></label><label className="field"><span>有效期</span><select aria-label="有效期" value={tokenDays} onChange={(event) => setTokenDays(Number(event.target.value))}><option value={7}>7 天</option><option value={30}>30 天</option><option value={90}>90 天</option><option value={365}>365 天</option></select></label><div className="field field-actions"><button className="button" onClick={() => run(createToken)}>创建设备令牌</button></div></div>
          {newToken && <div className="token-result"><strong>请立即保存，关闭后不再显示</strong><code>{newToken}</code><button className="button" onClick={() => setNewToken("")}>我已保存，隐藏令牌</button></div>}
          {devices.map((device) => <div className="history-row" key={device.id}><span>{device.label} · {device.scopes.join(" / ")}</span><span><small>{device.expiresAt ? new Date(device.expiresAt).toLocaleDateString() : "长期有效"}</small> <button className="link-button" onClick={() => run(() => revoke(device.id))}>撤销</button></span></div>)}
        </div>
        <SettingsPanel />
      </section>
    </fieldset>
  </main>;
}
