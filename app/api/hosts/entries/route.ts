import { failure, json, readJson } from "@/lib/http";
import { requireActor, sameOrigin } from "@/lib/auth";
import { commitAndBackup, getBranch } from "@/lib/repository";
import { validateDocument } from "@/lib/hosts";

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const actor = await requireActor(request, "write");
    const body = await readJson(request) as { branch?: string; version?: number; ip?: string; names?: string[]; comment?: string };
    const branchName = body.branch || "main";
    const branch = await getBranch(branchName);
    if (!branch) return json({ error: "分支不存在" }, { status: 404 });
    if (body.version !== branch.version) return json({ error: "分支版本已变化，请刷新后重试" }, { status: 409 });
    const document = validateDocument([...branch.document, { id: crypto.randomUUID(), kind: "entry", ip: body.ip || "", names: body.names || [], ...(body.comment ? { comment: body.comment } : {}) }]);
    const revision = await commitAndBackup(branchName, document, "add-entry", actor.login, branch.version);
    return json({ branch: branchName, version: revision.version, revisionId: revision.id, backupStatus: revision.backupStatus }, { status: 201 });
  } catch (error) { return failure(error); }
}
