import { timingSafeEqual } from "node:crypto";
import { requireActor } from "@/lib/auth";
import { failure, json } from "@/lib/http";
import { runScheduledSync } from "@/lib/sync";

function cronAuthorized(request: Request): boolean {
  const expected = process.env.CRON_SECRET;
  const header = request.headers.get("authorization") || "";
  if (!expected) return false;
  const actual = Buffer.from(header);
  const wanted = Buffer.from(`Bearer ${expected}`);
  return actual.length === wanted.length && timingSafeEqual(actual, wanted);
}

export async function GET(request: Request) {
  if (!cronAuthorized(request)) return json({ error: "需要有效权限" }, { status: 401 });
  try { return json(await runScheduledSync()); } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    await requireActor(request, "admin");
    return json(await runScheduledSync(true));
  } catch (error) { return failure(error); }
}
