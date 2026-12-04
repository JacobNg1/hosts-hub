import { serializeHosts } from "@/lib/hosts";
import { failure, json } from "@/lib/http";
import { getBranch } from "@/lib/repository";
import { verifyApiKey } from "@/lib/settings";
import type { Platform } from "@/lib/types";

const platforms = new Set<Platform>(["linux", "windows", "mac", "bsd"]);

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const header = request.headers.get("authorization") || "";
    const key = url.searchParams.get("key") || (header.startsWith("Bearer ") ? header.slice(7).trim() : "");
    if (!key || !(await verifyApiKey(key))) return json({ error: "需要有效 key" }, { status: 401 });
    const platform = (url.searchParams.get("platform") || "linux") as Platform;
    if (!platforms.has(platform)) return json({ error: "platform 无效" }, { status: 400 });
    const branchName = url.searchParams.get("branch") || "main";
    const branch = await getBranch(branchName);
    if (!branch) return json({ error: "分支不存在" }, { status: 404 });

    const updated = new Date(branch.updatedAt);
    const headers = {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Hosts-Branch": branch.name,
      "X-Hosts-Version": String(branch.version),
      "X-Hosts-Updated-At": updated.toISOString(),
      "X-Hosts-Server-Time": new Date().toISOString(),
      "Last-Modified": updated.toUTCString(),
    };

    const since = Date.parse(request.headers.get("if-modified-since") || "");
    if (Number.isFinite(since) && Math.floor(updated.getTime() / 1000) <= Math.floor(since / 1000)) {
      return new Response(null, { status: 304, headers });
    }
    return new Response(serializeHosts(branch.document, platform), { headers });
  } catch (error) { return failure(error); }
}
