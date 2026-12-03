import { requireActor, revokeDeviceToken } from "@/lib/auth";
import { failure, json } from "@/lib/http";

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await requireActor(request, "admin");
    const { id } = await context.params;
    await revokeDeviceToken(id);
    return json({ ok: true });
  } catch (error) { return failure(error); }
}
