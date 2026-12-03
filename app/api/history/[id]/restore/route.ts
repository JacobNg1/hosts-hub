import { requireActor, sameOrigin } from "@/lib/auth";
import { getBranch, getRevision, commitAndBackup } from "@/lib/repository";
import { failure, json } from "@/lib/http";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    sameOrigin(request);
    const actor = await requireActor(request, "write");
    const { id } = await context.params;
    const revision = await getRevision(id);
    if (!revision) return json({ error: "历史版本不存在" }, { status: 404 });
    const branch = await getBranch(revision.branchName);
    if (!branch) return json({ error: "分支不存在" }, { status: 404 });
    const body = await request.json().catch(() => ({})) as { version?: number };
    if (body.version !== branch.version) return json({ error: "分支版本已变化，请刷新后重试" }, { status: 409 });
    const restored = await commitAndBackup(branch.name, revision.document, `restore:${revision.version}`, actor.login, branch.version);
    return json({ branch: branch.name, version: restored.version, revisionId: restored.id, backupStatus: restored.backupStatus });
  } catch (error) { return failure(error); }
}
