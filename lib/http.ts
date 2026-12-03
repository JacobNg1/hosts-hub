export function json(data: unknown, init: ResponseInit = {}): Response {
  return Response.json(data, { ...init, headers: { "Cache-Control": "no-store", ...(init.headers || {}) } });
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "请求失败";
}

export async function failure(error: unknown): Promise<Response> {
  const message = error instanceof Response ? await error.text() : "服务暂不可用，请稍后重试";
  const status = error instanceof Response ? error.status : 503;
  return json({ error: message }, { status });
}

export function versionOf(value: unknown): number {
  if (value === null || value === undefined || value === "" || !Number.isSafeInteger(Number(value)) || Number(value) < 0) throw new Response("必须提供有效 version", { status: 400 });
  return Number(value);
}

export async function readText(request: Request): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 1024 * 1024) { await reader.cancel(); throw new Response("内容不能超过 1 MiB", { status: 413 }); }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function readJson(request: Request) {
  try { return JSON.parse(await readText(request)); }
  catch (error) { if (error instanceof Response) throw error; throw new Response("JSON 格式无效", { status: 400 }); }
}
