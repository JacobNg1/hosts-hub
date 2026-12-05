"use client";

import { useEffect, useRef, useState } from "react";
import type { Branch, HostLine, Revision } from "@/lib/types";
import CommandPalette, { type Command } from "./command-palette";
import SettingsPanel from "./settings-panel";
import Starfield from "./starfield";

type Device = { id: string; label: string; scopes: string[]; expiresAt: string | null };
type Section = "history" | "devices" | "backup" | "api";

const textOf = (document: HostLine[]) => document.map((line) => line.kind === "entry" ? line.ip + "\t" + line.names.join(" ") + (line.comment ? " " + line.comment : "") : line.raw).join("\n").trimEnd() + "\n";
const backupLabel = (status: string) => ({ backed_up: "已备份", disabled: "R2 未配置", failed: "备份失败，可重试", pending: "待备份" }[status] || status);
const platforms = [{ id: "linux", label: "Linux" }, { id: "windows", label: "Windows" }, { id: "mac", label: "macOS" }, { id: "bsd", label: "BSD" }];
const sections: { id: Section; label: string }[] = [{ id: "history", label: "历史记录" }, { id: "devices", label: "设备权限" }, { id: "backup", label: "R2 备份" }, { id: "api", label: "公开 API" }];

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
  const [creating, setCreating] = useState(false);
  const [entry, setEntry] = useState({ ip: "", names: "", comment: "" });
  const [mergePreview, setMergePreview] = useState<{ main: string; draft: string; mainVersion: number; sourceVersion: number } | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [tokenLabel, setTokenLabel] = useState("");
  const [tokenScope, setTokenScope] = useState("read");
  const [tokenDays, setTokenDays] = useState(30);
  const [newToken, setNewToken] = useState("");
  const [section, setSection] = useState<Section>("history");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const dirty = document !== savedText;

  async function run(action: () => Promise<void>) {
    if (running.current) return;
    running.current = true; setBusy(true);
    try { await action(); } catch (error) { setStatus(error instanceof Error ? error.message : "网络请求失败，请重试"); }
    finally { running.current = false; setBusy(false); }
  }
  async function refresh(name = branchName) {
    const [hosts, revisions, all] = await Promise.all([
      api("/api/hosts?branch=" + encodeURIComponent(name) + "&format=json"),
      api("/api/history?branch=" + encodeURIComponent(name)), api("/api/branches"),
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
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); setPaletteOpen((open) => !open); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    if (!menuOpen) return;
    const onClick = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    window.document.addEventListener("click", onClick);
    return () => window.document.removeEventListener("click", onClick);
  }, [menuOpen]);
  function canDiscard() { return !dirty || window.confirm("有尚未保存的修改，确认放弃吗？"); }

  async function save() {
    const result = await api("/api/hosts?branch=" + encodeURIComponent(branchName) + "&version=" + version, { method: "PUT", headers: { "Content-Type": "text/plain; charset=utf-8" }, body: document });
    await refresh(); setStatus("已保存 v" + result.version + " · " + backupLabel(result.backupStatus));
  }
  async function normalize() {
    const result = await api("/api/hosts/normalize", { method: "POST", headers: { "Content-Type": "text/plain" }, body: document });
    setDocument(result.content); setStatus(["已统一格式并去除重复映射，保存后生效。", ...result.warnings].join(" "));
  }
  async function previewMerge() {
    if (dirty) { setStatus("请先保存草稿，再比较合并。"); return; }
    const [main, draft] = await Promise.all([api("/api/hosts?format=json"), api("/api/hosts?branch=" + encodeURIComponent(branchName) + "&format=json")]);
    setMergePreview({ main: textOf(main.document), draft: textOf(draft.document), mainVersion: main.version, sourceVersion: draft.version });
  }
  async function merge() {
    if (!mergePreview || !window.confirm("将 " + branchName + " 发布到 main？")) return;
    const result = await api("/api/branches/" + encodeURIComponent(branchName) + "/merge", post({ version: mergePreview.mainVersion, sourceVersion: mergePreview.sourceVersion }));
    await refresh("main"); setStatus("已发布 main v" + result.version + " · " + backupLabel(result.backupStatus));
  }
  async function upload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; if (!file) return;
    event.target.value = "";
    if (file.size > 1024 * 1024) { setStatus("hosts 文件不能超过 1 MiB"); return; }
    if (!canDiscard()) return;
    setDocument(await file.text()); setStatus("已载入 " + file.name + "，保存后生效。");
  }
  function appendEntry() {
    if (!entry.ip.trim() || !entry.names.trim() || /[\r\n]/.test(entry.comment)) { setStatus("请填写 IP 和域名，注释不能换行。"); return; }
    setDocument(document.trimEnd() + "\n" + entry.ip.trim() + "\t" + entry.names.trim() + (entry.comment ? " # " + entry.comment.replace(/^#\s*/, "") : "") + "\n");
    setEntry({ ip: "", names: "", comment: "" }); setStatus("条目已加入编辑区，保存后生效。");
  }
  async function createBranch() {
    if (!canDiscard()) return;
    const result = await api("/api/branches", post({ name: newBranch, from: branchName }));
    setNewBranch(""); setCreating(false); await refresh(result.branch.name); setStatus("草稿分支已创建。");
  }
  async function restore(revision: Revision) {
    if (!canDiscard() || !window.confirm("恢复到 v" + revision.version + "？会新增一条历史记录。")) return;
    const result = await api("/api/history/" + revision.id + "/restore", post({ version }));
    await refresh(); setStatus("已恢复为新版本 v" + result.version + " · " + backupLabel(result.backupStatus));
  }
  async function retry(revisionId?: string) {
    await api("/api/backup", post({ revisionId }));
    const result = await api("/api/history?branch=" + encodeURIComponent(branchName));
    setHistory(result.revisions); setStatus("备份重试已完成，请查看各版本状态。");
  }
  async function createToken() {
    const result = await api("/api/device-tokens", post({ label: tokenLabel, scopes: tokenScope === "write" ? ["read", "write"] : ["read"], expiresAt: new Date(Date.now() + tokenDays * 86400000).toISOString() }));
    setNewToken(result.token); setTokenLabel(""); setDevices((await api("/api/device-tokens")).tokens);
  }
  async function revoke(id: string) {
    if (!window.confirm("撤销后该设备立即失去访问权限，继续吗？")) return;
    await api("/api/device-tokens/" + id, { method: "DELETE" }); setDevices((await api("/api/device-tokens")).tokens);
  }
  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); setStatus("已复制到剪贴板。"); }
    catch { setStatus("复制失败，请手动选择文本。"); }
  }
  async function syncNow() {
    const result = await api("/api/sync", { method: "POST" });
    setStatus(result.ok ? "已同步 · " + new Date(result.at).toLocaleString() : "已跳过：" + result.skipped);
  }
  const rows = document.split(/\r?\n/).filter((line) => line.trim() && !line.trimStart().startsWith("#"));
  const commands: Command[] = [
    ...sections.map((item) => ({ id: "section-" + item.id, label: "打开 " + item.label, group: "分区", action: () => setSection(item.id) })),
    ...branches.map((item) => ({ id: "branch-" + item.name, label: "切换到 " + item.name, group: "分支", hint: "v" + item.version, action: () => { if (canDiscard()) void run(() => refresh(item.name)); } })),
    { id: "save", label: "保存并备份", group: "动作", action: () => void run(save) },
    { id: "normalize", label: "整理格式", group: "动作", action: () => void run(normalize) },
    { id: "sync", label: "立即同步一次", group: "动作", action: () => void run(syncNow) },
  ];

  return (
    <div className="app">
      <Starfield />
      <header className="console">
        <div className="console-brand">
          <span className="brand-mark" aria-hidden="true">H</span>
          <div className="brand-text">
            <span className="eyebrow">HOSTS HUB</span>
            <h1>统一维护一份 hosts</h1>
          </div>
        </div>
        <nav className="branch-bar" aria-label="分支">
          {branches.map((branch) => (
            <button key={branch.name} className={"pill" + (branch.name === branchName ? " active" : "")} onClick={() => { if (canDiscard()) void run(() => refresh(branch.name)); }}>
              <span className="pill-name">{branch.name}</span>
              <span className="pill-version">v{branch.version}</span>
            </button>
          ))}
          <button className="pill pill-ghost" onClick={() => setCreating((value) => !value)}>+ 分支</button>
          {creating ? (
            <span className="pill-create">
              <input aria-label="新分支名" value={newBranch} onChange={(event) => setNewBranch(event.target.value)} placeholder="分支名" />
              <button className="button" onClick={() => void run(createBranch)}>创建</button>
            </span>
          ) : null}
        </nav>
        <div className="console-tools">
          <button className="command-trigger" onClick={() => setPaletteOpen(true)}>搜索命令<kbd>⌘K</kbd></button>
          <span className="pulse-state"><i />{updatedAt ? "同步于 " + new Date(updatedAt).toLocaleTimeString() : "未同步"}</span>
          <span className="user-chip">{actor}<form action="/api/auth/logout" method="post"><button className="link-button">退出</button></form></span>
        </div>
      </header>
      <main className="stage">
        <div className="stage-head">
          <div className="stage-title">
            <span className="eyebrow">{branchName === "main" ? "PUBLISHED" : "DRAFT"}</span>
            <h2>{branchName}<span className="version-chip">v{version}</span>{dirty ? <span className="dirty-chip">未保存</span> : null}</h2>
            <span className="muted">{updatedAt ? "更新于 " + new Date(updatedAt).toLocaleString() : "尚未保存"}</span>
          </div>
          <div className="actions">
            <label className="button upload">上传 hosts<input type="file" hidden onChange={(event) => void run(() => upload(event))} /></label>
            <button className="button" onClick={() => void run(normalize)}>整理格式</button>
            <button className="button primary" onClick={() => void run(save)}>保存并备份</button>
            {branchName !== "main" ? <button className="button" onClick={() => void run(previewMerge)}>比较并合并</button> : null}
            <div className="menu" ref={menuRef}>
              <button className="button" aria-expanded={menuOpen} onClick={() => setMenuOpen((value) => !value)}>下载 ▾</button>
              {menuOpen ? (
                <div className="menu-pop" role="menu">
                  {platforms.map((platform) => (
                    <a key={platform.id} role="menuitem" className="menu-item" href={"/api/hosts?branch=" + encodeURIComponent(branchName) + "&platform=" + platform.id} onClick={() => setMenuOpen(false)}>{platform.label} hosts<span>↘</span></a>
                  ))}
                  <a role="menuitem" className="menu-item" href={"/api/export/windows?branch=" + encodeURIComponent(branchName)} onClick={() => setMenuOpen(false)}>Windows 一键脚本<span>.bat</span></a>
                </div>
              ) : null}
            </div>
          </div>
        </div>
        <div className="status" role="status">{busy ? "正在处理…" : status || "main 为正式版本。草稿需比较确认后发布；每次保存会记录历史。"}</div>
        <section className="workbench">
          <div className="work-main">
            <div className="section-label">原始文件<span>v{version}</span></div>
            <textarea aria-label="hosts 编辑器" className="editor" value={document} onChange={(event) => { setDocument(event.target.value); setMergePreview(null); }} spellCheck={false} />
          </div>
          <aside className="work-side">
            <div className="section-label">条目预览<span>{rows.length} 行</span></div>
            <div className="entry-list">
              {rows.map((line, index) => (
                <div className="entry-row" key={index}>
                  <span className="entry-ip">{line.split(/\s+/)[0]}</span>
                  <span className="entry-names">{line.trim().split(/\s+/).slice(1).join(" ")}</span>
                </div>
              ))}
              {!rows.length ? <p className="muted">上传文件或添加条目开始维护。</p> : null}
            </div>
            <div className="entry-form">
              <input aria-label="IP 地址" placeholder="IP 地址" value={entry.ip} onChange={(event) => setEntry({ ...entry, ip: event.target.value })} />
              <input aria-label="域名" placeholder="域名，可空格分隔" value={entry.names} onChange={(event) => setEntry({ ...entry, names: event.target.value })} />
              <input aria-label="注释" placeholder="注释（可选）" value={entry.comment} onChange={(event) => setEntry({ ...entry, comment: event.target.value })} />
              <button className="button" onClick={appendEntry}>添加到编辑区</button>
            </div>
          </aside>
        </section>
        {mergePreview ? (
          <section className="diff-view">
            <div className="section-label">发布差异<span>main v{mergePreview.mainVersion} ← 草稿 v{mergePreview.sourceVersion}</span></div>
            <div className="diff-grid">
              <div><h4>当前 main</h4><pre className="diff old">{mergePreview.main}</pre></div>
              <div><h4>草稿</h4><pre className="diff new">{mergePreview.draft}</pre></div>
            </div>
            <div className="diff-actions"><button className="button primary" onClick={() => void run(merge)}>确认发布到 main</button></div>
          </section>
        ) : null}
        <section className="activity">
          <div className="tabstrip" role="tablist" aria-label="历史与设置">
            {sections.map((item) => (
              <button key={item.id} role="tab" type="button" aria-selected={section === item.id} className={"tab" + (section === item.id ? " active" : "")} onClick={() => setSection(item.id)}>{item.label}</button>
            ))}
          </div>
          <div className="tabpanel" role="tabpanel">
            {section === "history" ? (
              <>
                <div className="section-label">历史记录<span>最近 100 个版本</span></div>
                <div className="timeline">
                  {history.map((revision) => (
                    <div className="history-row" key={revision.id}>
                      <span className="history-main"><span className="version-chip">v{revision.version}</span>{revision.action} · {revision.actor}</span>
                      <span className="history-side">
                        <small>{backupLabel(revision.backupStatus)} · {new Date(revision.createdAt).toLocaleString()}</small>
                        <span className="row-actions">
                          <button className="link-button" onClick={() => void run(() => restore(revision))}>恢复</button>
                          {revision.backupStatus !== "backed_up" ? <button className="link-button" onClick={() => void run(() => retry(revision.id))}>重试备份</button> : null}
                        </span>
                      </span>
                    </div>
                  ))}
                  {!history.length ? <p className="muted">首次保存后自动记录。</p> : null}
                </div>
                <div className="tab-actions"><button className="link-button" onClick={() => void run(() => retry())}>重试未完成备份</button></div>
              </>
            ) : null}
            {section === "devices" ? (
              <>
                <div className="section-label">设备权限<span>默认只读，令牌可随时撤销</span></div>
                <div className="field-grid">
                  <label className="field"><span>设备名称</span><input aria-label="设备名称" placeholder="例如 laptop" value={tokenLabel} onChange={(event) => setTokenLabel(event.target.value)} /></label>
                  <label className="field"><span>设备权限</span><select aria-label="设备权限" value={tokenScope} onChange={(event) => setTokenScope(event.target.value)}><option value="read">只读下载</option><option value="write">读取和更新 hosts</option></select></label>
                  <label className="field"><span>有效期</span><select aria-label="有效期" value={tokenDays} onChange={(event) => setTokenDays(Number(event.target.value))}><option value={7}>7 天</option><option value={30}>30 天</option><option value={90}>90 天</option><option value={365}>365 天</option></select></label>
                  <div className="field field-actions"><button className="button" onClick={() => void run(createToken)}>创建设备令牌</button></div>
                </div>
                {newToken ? (
                  <div className="token-result">
                    <strong>请立即保存，关闭后不再显示</strong>
                    <div className="token-value">{newToken}</div>
                    <div className="token-actions">
                      <button className="button" onClick={() => void copy(newToken)}>复制</button>
                      <button className="button" onClick={() => setNewToken("")}>我已保存，隐藏令牌</button>
                    </div>
                  </div>
                ) : null}
                <div className="timeline">
                  {devices.map((device) => (
                    <div className="history-row" key={device.id}>
                      <span className="history-main">{device.label} · {device.scopes.join(" / ")}</span>
                      <span className="history-side">
                        <small>{device.expiresAt ? new Date(device.expiresAt).toLocaleDateString() : "长期有效"}</small>
                        <span className="row-actions"><button className="link-button" onClick={() => void run(() => revoke(device.id))}>撤销</button></span>
                      </span>
                    </div>
                  ))}
                  {!devices.length ? <p className="muted">还没有设备令牌。</p> : null}
                </div>
              </>
            ) : null}
            {section === "backup" ? <SettingsPanel section="backup" /> : null}
            {section === "api" ? <SettingsPanel section="api" /> : null}
          </div>
        </section>
      </main>
      <CommandPalette open={paletteOpen} commands={commands} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
