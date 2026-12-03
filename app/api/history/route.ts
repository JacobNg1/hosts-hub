import { requireActor } from "@/lib/auth";
import { listRevisions } from "@/lib/repository";
import { failure, json } from "@/lib/http";

export async function GET(request: Request) {
  try {
    await requireActor(request, "read");
    const branch = new URL(request.url).searchParams.get("branch") || "main";
    return json({ revisions: await listRevisions(branch) });
  } catch (error) { return failure(error); }
}
