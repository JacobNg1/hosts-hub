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
    const branch = await getBranch("main");
    if (!branch) return json({ error: "分支不存在" }, { status: 404 });
    return new Response(serializeHosts(branch.document, platform), {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Hosts-Version": String(branch.version),
        "X-Hosts-Updated-At": branch.updatedAt,
        "X-Hosts-Server-Time": new Date().toISOString(),
        "Last-Modified": new Date(branch.updatedAt).toUTCString(),
      },
    });
  } catch (error) { return failure(error); }
}
