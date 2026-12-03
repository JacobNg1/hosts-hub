import { requireActor, sameOrigin } from "@/lib/auth";
import { commitAndBackup, getBranch } from "@/lib/repository";
import { failure, json } from "@/lib/http";

export async function POST(request: Request, context: { params: Promise<{ name: string }> }) {
  try {
    sameOrigin(request);
    const actor = await requireActor(request, "admin");
    const { name } = await context.params;
    const source = await getBranch(name);
    const main = await getBranch("main");
    if (!source || !main) return json({ error: "分支不存在" }, { status: 404 });
    const body = await request.json().catch(() => ({})) as { version?: number };
    if (body.version !== main.version) return json({ error: "main 已变化，请刷新后重试" }, { status: 409 });
    const revision = await commitAndBackup("main", source.document, `merge:${name}`, actor.login, main.version);
    return json({ branch: "main", source: name, version: revision.version, revisionId: revision.id, backupStatus: revision.backupStatus });
  } catch (error) { return failure(error); }
}
