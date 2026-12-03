import { requireActor, sameOrigin } from "@/lib/auth";
import { mergeBranch, getBranch } from "@/lib/repository";
import { failure, json, readJson } from "@/lib/http";

export async function POST(request: Request, context: { params: Promise<{ name: string }> }) {
  try {
    sameOrigin(request);
    const actor = await requireActor(request, "admin");
    const { name } = await context.params;
    const source = await getBranch(name);
    const main = await getBranch("main");
    if (!source || !main) return json({ error: "分支不存在" }, { status: 404 });
    const body = await readJson(request) as { version?: number; sourceVersion?: number };
    if (body.version !== main.version) return json({ error: "main 已变化，请刷新后重试" }, { status: 409 });
    if (body.sourceVersion !== source.version) return json({ error: "草稿已变化，请刷新" }, { status: 409 });
    const revision = await mergeBranch(name, actor.login, main.version, source.version);
    return json({ branch: "main", source: name, version: revision.version, revisionId: revision.id, backupStatus: revision.backupStatus });
  } catch (error) { return failure(error); }
}
