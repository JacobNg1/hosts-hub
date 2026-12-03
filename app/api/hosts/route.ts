import { parseHosts, serializeHosts } from "@/lib/hosts";
import { failure, json } from "@/lib/http";
import { requireActor, sameOrigin } from "@/lib/auth";
import { commitAndBackup, getBranch } from "@/lib/repository";
import type { HostLine, Platform } from "@/lib/types";

const platforms = new Set<Platform>(["linux", "windows", "mac", "bsd"]);

export async function GET(request: Request) {
  try {
    await requireActor(request, "read");
    const url = new URL(request.url);
    const branchName = url.searchParams.get("branch") || "main";
    const platform = (url.searchParams.get("platform") || "linux") as Platform;
    if (!platforms.has(platform)) return json({ error: "platform 无效" }, { status: 400 });
    const branch = await getBranch(branchName);
    if (!branch) return json({ error: "分支不存在" }, { status: 404 });
    if (url.searchParams.get("format") === "json") return json({ branch: branch.name, version: branch.version, document: branch.document });
    return new Response(serializeHosts(branch.document, platform), { headers: { "Content-Type": "text/plain; charset=utf-8", "Content-Disposition": `attachment; filename=hosts-${branch.name}-${platform}`, "Cache-Control": "no-store", "X-Hosts-Version": String(branch.version) } });
  } catch (error) { return failure(error); }
}

export async function PUT(request: Request) {
  try {
    sameOrigin(request);
    const actor = await requireActor(request, "write");
    const url = new URL(request.url);
    const branchName = url.searchParams.get("branch") || "main";
    const expectedVersion = Number(url.searchParams.get("version"));
    if (!Number.isInteger(expectedVersion) || expectedVersion < 0) return json({ error: "必须提供有效 version" }, { status: 400 });
    const contentType = request.headers.get("content-type") || "";
    const body = contentType.includes("application/json") ? await request.json() as { document?: unknown } : await request.text();
    const document = typeof body === "string" ? parseHosts(body) : body.document;
    if (!Array.isArray(document)) return json({ error: "document 必须是 hosts 文档数组或纯文本" }, { status: 400 });
    const revision = await commitAndBackup(branchName, document as HostLine[], "update", actor.login, expectedVersion);
    return json({ branch: branchName, version: revision.version, revisionId: revision.id, backupStatus: revision.backupStatus });
  } catch (error) { return failure(error); }
}
