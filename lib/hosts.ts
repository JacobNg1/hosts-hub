import { isIP } from "node:net";
import { randomUUID } from "node:crypto";
import type { HostLine, Platform } from "./types";

const namePattern = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,253}[A-Za-z0-9])?$/;

export function parseHosts(content: string): HostLine[] {
  if (Buffer.byteLength(content, "utf8") > 1024 * 1024) throw new Error("hosts 文件不能超过 1 MiB");
  return content.replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n").map((line) => {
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
  if (!Array.isArray(document) || document.length > 10000) throw new Error("hosts 条目数量无效");
  return document.map((line) => {
    if (!line || typeof line !== "object" || typeof line.id !== "string" || !line.id) throw new Error("hosts 条目缺少 id");
    if (line.kind === "entry") {
      if (!isIP(line.ip) || !Array.isArray(line.names) || line.names.length === 0 || !line.names.every((name) => namePattern.test(name))) {
        throw new Error("hosts 条目格式无效");
      }
      return { id: line.id, kind: "entry", ip: line.ip, names: [...new Set(line.names)], ...(line.comment ? { comment: line.comment.trim() } : {}) };
    }
    if (!["comment", "blank", "raw"].includes(line.kind) || typeof line.raw !== "string" || line.raw.length > 4096) throw new Error("hosts 文本行无效");
    return { id: line.id, kind: line.kind, raw: line.raw };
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
