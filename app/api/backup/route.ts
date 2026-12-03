import { timingSafeEqual } from "node:crypto";
import { requireActor } from "@/lib/auth";
import { failure, json, readJson } from "@/lib/http";
import { getRevision, retryBackups, saveBackup } from "@/lib/repository";

export async function POST(request: Request) {
  try {
    await requireActor(request, "admin");
    const body = await readJson(request) as { revisionId?: string };
    if (!body.revisionId) return json({ revisions: await retryBackups() });
    const revision = await getRevision(body.revisionId);
    if (!revision) return json({ error: "历史版本不存在" }, { status: 404 });
    return json({ revision: await saveBackup(revision) });
  } catch (error) { return failure(error); }
}

export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET;
  const header = request.headers.get("authorization") || "";
  if (!expected || Buffer.byteLength(header) !== Buffer.byteLength(`Bearer ${expected}`) || !timingSafeEqual(Buffer.from(header), Buffer.from(`Bearer ${expected}`))) return json({ error: "需要有效权限" }, { status: 401 });
  try { return json({ revisions: await retryBackups() }); } catch (error) { return failure(error); }
}
