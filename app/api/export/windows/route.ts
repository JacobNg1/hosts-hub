import { requireActor } from "@/lib/auth";
import { failure } from "@/lib/http";
import { listBranches } from "@/lib/repository";
import { buildApplyScript } from "@/lib/windows-script";

export async function GET(request: Request) {
  try {
    await requireActor(request, "read");
    const url = new URL(request.url);
    const requested = url.searchParams.get("branch") || "main";
    const branches = await listBranches();
    if (!branches.some((branch) => branch.name === requested)) return new Response("分支不存在", { status: 404 });

    const script = buildApplyScript({ origin: url.origin, branch: requested });
    return new Response(script, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": 'attachment; filename="apply-hosts.bat"',
        "Cache-Control": "no-store",
      },
    });
  } catch (error) { return failure(error); }
}
