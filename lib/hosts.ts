import { isIP } from "node:net";
import { randomUUID } from "node:crypto";
import type { HostLine, Platform } from "./types";

const namePattern = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,253}[A-Za-z0-9])?$/;

export function parseHosts(content: string): HostLine[] {
  if (Buffer.byteLength(content, "utf8") > 1024 * 1024) throw new Response("hosts 文件不能超过 1 MiB", { status: 413 });
  return content.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n").map((line) => {
    if (!line.trim()) return { id: randomUUID(), kind: "blank", raw: "" } as const;
    if (line.trimStart().startsWith("#")) return { id: randomUUID(), kind: "comment", raw: line } as const;
    const hash = line.indexOf("#");
    const value = hash >= 0 ? line.slice(0, hash) : line;
    const comment = hash >= 0 ? line.slice(hash).trim() : undefined;
    const fields = value.trim().split(/\s+/).filter(Boolean);
    if (fields.length >= 2 && isIP(fields[0]) && fields.slice(1).every((name) => namePattern.test(name))) {
      return { id: randomUUID(), kind: "entry", ip: fields[0], names: fields.slice(1), ...(comment ? { comment } : {}) } as const;
    }
    return { id: randomUUID(), kind: "raw", raw: line } as const;
  });
}

export function validateDocument(document: HostLine[]): HostLine[] {
  if (!Array.isArray(document) || document.length > 10000) throw new Response("hosts 条目数量无效", { status: 400 });
  const ids = new Set<string>();
  const result: HostLine[] = document.map((line) => {
    if (!line || typeof line !== "object" || typeof line.id !== "string" || !line.id) throw new Response("hosts 条目缺少 id", { status: 400 });
    if (ids.has(line.id)) throw new Response("条目 id 重复", { status: 400 });
    ids.add(line.id);
    if (line.kind === "entry") {
      if (typeof line.ip !== "string" || !isIP(line.ip) || !Array.isArray(line.names) || line.names.length === 0 || !line.names.every((name) => typeof name === "string" && namePattern.test(name))) {
        throw new Response("hosts 条目格式无效", { status: 400 });
      }
      if (line.comment !== undefined && (typeof line.comment !== "string" || /[\r\n\0]/.test(line.comment))) throw new Response("注释包含无效换行", { status: 400 });
      return { id: line.id, kind: "entry", ip: line.ip, names: [...new Set(line.names)], ...(line.comment ? { comment: "# " + line.comment.replace(/^#\s*/, "").trim() } : {}) };
    }
    if (!["comment", "blank", "raw"].includes(line.kind) || typeof line.raw !== "string" || line.raw.length > 4096 || /[\r\n\0]/.test(line.raw)) throw new Response("hosts 文本行无效", { status: 400 });
    return { id: line.id, kind: line.kind, raw: line.raw };
  });
  if (Buffer.byteLength(JSON.stringify(result)) > 2 * 1024 * 1024) throw new Response("文档过大", { status: 413 });
  return result;
}

export function normalizeHosts(document: HostLine[]): HostLine[] {
  const seen = new Set<string>();
  return validateDocument(document).flatMap((line): HostLine[] => {
    if (line.kind !== "entry") return [line];
    const names = line.names.filter((name) => {
      const key = `${line.ip.toLowerCase()} ${name.toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (names.length) return [{ ...line, names }];
    return line.comment ? [{ id: line.id, kind: "comment", raw: line.comment }] : [];
  });
}

export function serializeHosts(document: HostLine[], platform: Platform = "linux"): string {
  const lines = validateDocument(document).map((line) => {
    if (line.kind !== "entry") return line.raw;
    return `${line.ip}\t${line.names.join(" ")}${line.comment ? ` ${line.comment}` : ""}`;
  });
  const newline = platform === "windows" ? "\r\n" : "\n";
  return lines.join(newline).replace(/(?:\r?\n)*$/, "") + newline;
}

export function platformLabel(platform: Platform): string {
  return ({ linux: "Linux", windows: "Windows", mac: "macOS", bsd: "BSD" })[platform];
}
