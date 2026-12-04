import { requireActor } from "@/lib/auth";
import { failure, json, readJson } from "@/lib/http";
import { getApiKeyView, getR2View, getSchedule, rotateApiKey, saveR2Config, saveSchedule } from "@/lib/settings";

export async function GET(request: Request) {
  try {
    await requireActor(request, "admin");
    const [r2, schedule, apiKey] = await Promise.all([getR2View(), getSchedule(), getApiKeyView()]);
    return json({ r2, schedule, apiKey });
  } catch (error) { return failure(error); }
}

export async function PUT(request: Request) {
  try {
    await requireActor(request, "admin");
    const body = await readJson(request) as { r2?: Parameters<typeof saveR2Config>[0]; schedule?: Parameters<typeof saveSchedule>[0] };
    if (body.r2) await saveR2Config(body.r2);
    if (body.schedule) await saveSchedule(body.schedule);
    const [r2, schedule] = await Promise.all([getR2View(), getSchedule()]);
    return json({ r2, schedule });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    await requireActor(request, "admin");
    const body = await readJson(request) as { action?: string; key?: string };
    if (body.action !== "rotate-api-key") return json({ error: "不支持的操作" }, { status: 400 });
    const key = await rotateApiKey(body.key);
    return json({ key, ...(await getApiKeyView()) });
  } catch (error) { return failure(error); }
}
