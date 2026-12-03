import { requireActor, sameOrigin } from "@/lib/auth";
import { createBranch, listBranches } from "@/lib/repository";
import { failure, json, readJson } from "@/lib/http";

export async function GET(request: Request) {
  try { await requireActor(request, "read"); return json({ branches: await listBranches() }); } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const actor = await requireActor(request, "admin");
    const body = await readJson(request) as { name?: string; from?: string };
    const branch = await createBranch(body.name || "", body.from || "main", actor.login);
    return json({ branch }, { status: 201 });
  } catch (error) { return failure(error); }
}
