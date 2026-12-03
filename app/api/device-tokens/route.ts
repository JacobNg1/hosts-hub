import { createDeviceToken, listDeviceTokens, requireActor } from "@/lib/auth";
import { failure, json, readJson } from "@/lib/http";

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request, "admin");
    const body = await readJson(request) as { label?: string; scopes?: string[]; expiresAt?: string | null };
    const scopes = (body.scopes || ["read"]).filter((scope) => ["read", "write"].includes(scope));
    if (!body.label?.trim() || scopes.length === 0) return json({ error: "label 和 scopes 必填" }, { status: 400 });
    const token = await createDeviceToken(body.label.trim(), scopes, body.expiresAt || null);
    return json({ token, label: body.label.trim(), scopes, createdBy: actor.login }, { status: 201 });
  } catch (error) { return failure(error); }
}

export async function GET(request: Request) {
  try { await requireActor(request, "admin"); return json({ tokens: await listDeviceTokens() }); } catch (error) { return failure(error); }
}
