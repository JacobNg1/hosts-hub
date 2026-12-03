"use client";

import { useMemo, useState } from "react";
import type { Branch, HostLine, Revision } from "@/lib/types";

function textOf(document: HostLine[]): string {
  return document.map((line) => line.kind === "entry" ? `${line.ip}\t${line.names.join(" ")}${line.comment ? ` ${line.comment}` : ""}` : line.raw).join("\n");
}

function entriesOf(text: string): { id: string; ip: string; names: string[] }[] {
  return text.split(/\r?\n/).flatMap((line, index) => {
    const fields = line.split("#", 1)[0].trim().split(/\s+/).filter(Boolean);
    return fields.length >= 2 && /^(?:\d{1,3}\.){3}\d{1,3}$|:/.test(fields[0]) ? [{ id: `${index}-${line}`, ip: fields[0], names: fields.slice(1) }] : [];
  });
}

export default function Dashboard({ actor, initialBranches, initialMain }: { actor: string; initialBranches: Branch[]; initialMain: Branch | null }) {
  const [branches, setBranches] = useState(initialBranches);
  const [branchName, setBranchName] = useState("main");
  const [document, setDocument] = useState(textOf(initialMain?.document || []));
  const [version, setVersion] = useState(initialMain?.version || 0);
  const [history, setHistory] = useState<Revision[]>([]);
  const [status, setStatus] = useState("");
  const [newBranch, setNewBranch] = useState("");
  const [entry, setEntry] = useState({ ip: "", names: "", comment: "" });
  const entries = useMemo(() => entriesOf(document), [document]);

  async function selectBranch(name: string) {
    setBranchName(name);
    const result = await fetch(`/api/hosts?branch=${encodeURIComponent(name)}&format=json`, { cache: "no-store" });
    const data = await result.json();
    if (!result.ok) return setStatus(data.error || "读取失败");
    setDocument(textOf(data.document)); setVersion(data.version);
    const revisions = await fetch(`/api/history?branch=${encodeURIComponent(name)}`, { cache: "no-store" });
    setHistory((await revisions.json()).revisions || []);
  }

  async function save() {
    setStatus("保存中…");
    const response = await fetch(`/api/hosts?branch=${encodeURIComponent(branchName)}&version=${version}`, { method: "PUT", headers: { "Content-Type": "text/plain; charset=utf-8" }, body: document });
    const data = await response.json();
    if (!response.ok) return setStatus(data.error || "保存失败");
    setVersion(data.version); setStatus(`已保存 v${data.version}，R2：${data.backupStatus}`); await selectBranch(branchName);
  }

  async function upload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setDocument(await file.text());
    setStatus(`已载入 ${file.name}，点击保存并备份后生效。`);
    event.target.value = "";
  }

  async function addEntry() {
    const response = await fetch("/api/hosts/entries", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ branch: branchName, version, ip: entry.ip, names: entry.names.split(/\s+/).filter(Boolean), comment: entry.comment }) });
    const data = await response.json();
    if (!response.ok) return setStatus(data.error || "添加失败");
    setEntry({ ip: "", names: "", comment: "" }); setStatus(`已添加，R2：${data.backupStatus}`); await selectBranch(branchName);
  }

  async function createBranch() {
    const response = await fetch("/api/branches", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: newBranch, from: branchName }) });
    const data = await response.json();
    if (!response.ok) return setStatus(data.error || "创建分支失败");
    setBranches([...branches, data.branch]); setNewBranch(""); setStatus(`分支 ${data.branch.name} 已创建`); await selectBranch(data.branch.name);
  }

  async function merge() {
    if (branchName === "main") return;
    const response = await fetch(`/api/branches/${encodeURIComponent(branchName)}/merge`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: branches.find((item) => item.name === "main")?.version || 0 }) });
    const data = await response.json();
    setStatus(response.ok ? `已合并到 main v${data.version}，R2：${data.backupStatus}` : data.error || "合并失败");
  }

  async function restore(id: string) {
    const response = await fetch(`/api/history/${id}/restore`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version }) });
    const data = await response.json();
    setStatus(response.ok ? `已恢复为新版本 v${data.version}，R2：${data.backupStatus}` : data.error || "恢复失败");
    if (response.ok) await selectBranch(branchName);
  }

  return <main className="shell"><header className="topbar"><div><span className="eyebrow">HOSTS HUB</span><h1>统一维护一份 hosts</h1></div><div className="user-chip">{actor}<form action="/api/auth/logout" method="post"><button className="link-button">退出</button></form></div></header><div className="workspace"><aside className="sidebar"><div className="side-title">分支</div>{branches.map((branch) => <button key={branch.name} className={`branch-button ${branch.name === branchName ? "active" : ""}`} onClick={() => selectBranch(branch.name)}><span>{branch.name === "main" ? "◆" : "◇"} {branch.name}</span><small>v{branch.version}</small></button>)}<div className="new-branch"><input value={newBranch} onChange={(event) => setNewBranch(event.target.value)} placeholder="新分支名"/><button className="button" onClick={createBranch}>创建</button></div><div className="side-title spaced">下载</div>{["linux", "windows", "mac", "bsd"].map((platform) => <a className="download-link" key={platform} href={`/api/hosts?branch=${encodeURIComponent(branchName)}&platform=${platform}`}>{platform === "windows" ? "Windows" : platform === "mac" ? "macOS" : platform.toUpperCase()} hosts</a>)}</aside><section className="content"><div className="content-head"><div><span className="eyebrow">{branchName === "main" ? "PUBLISHED" : "DRAFT BRANCH"}</span><h2>{branchName}</h2></div><div className="actions"><label className="button">上传 hosts<input type="file" accept=".hosts,.txt" hidden onChange={upload}/></label><button className="button primary" onClick={save}>保存并备份</button>{branchName !== "main" && <button className="button" onClick={merge}>合并到 main</button>}</div></div><div className="status">{status || "保存会创建历史版本，并自动备份到 R2。"}</div><div className="editor-grid"><div className="panel"><div className="panel-head"><h3>原始文件</h3><span>v{version}</span></div><textarea className="editor" value={document} onChange={(event) => setDocument(event.target.value)} spellCheck={false}/></div><div className="panel"><div className="panel-head"><h3>解析条目</h3><span>{entries.length} 条</span></div><div className="entry-list">{entries.length ? entries.map((item) => <div className="entry-row" key={item.id}><code>{item.ip}</code><span>{item.names.join(" ")}</span></div>) : <p className="muted">还没有有效条目。可以直接编辑左侧文本，或添加一条记录。</p>}</div><div className="add-entry"><input placeholder="IP 地址" value={entry.ip} onChange={(event) => setEntry({ ...entry, ip: event.target.value })}/><input placeholder="域名，可空格分隔" value={entry.names} onChange={(event) => setEntry({ ...entry, names: event.target.value })}/><input placeholder="注释（可选）" value={entry.comment} onChange={(event) => setEntry({ ...entry, comment: event.target.value })}/><button className="button" onClick={addEntry}>添加条目</button></div></div></div><div className="panel history"><div className="panel-head"><h3>历史记录</h3><button className="link-button" onClick={() => selectBranch(branchName)}>刷新</button></div>{history.length ? history.map((item) => <div className="history-row" key={item.id}><span><strong>v{item.version}</strong> {item.action} · {item.actor}</span><span><small>{item.backupStatus} · {new Date(item.createdAt).toLocaleString()}</small> <button className="link-button" onClick={() => restore(item.id)}>恢复</button></span></div>) : <p className="muted">切换分支或保存后加载历史记录。</p>}</div></section></div></main>;
}
