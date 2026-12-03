import { json } from "@/lib/http";
import { query } from "@/lib/db";

export async function GET() {
  try {
    await query("select 1");
    return json({ ok: true, service: "hosts-hub" });
  } catch {
    return json({ ok: false, service: "hosts-hub" }, { status: 503 });
  }
}
