export function json(data: unknown, init: ResponseInit = {}): Response {
  return Response.json(data, { ...init, headers: { "Cache-Control": "no-store", ...(init.headers || {}) } });
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "请求失败";
}

export function failure(error: unknown): Response {
  const message = error instanceof Response ? (error.status === 401 ? "需要有效权限" : error.statusText || "请求失败") : errorMessage(error);
  const status = error instanceof Response ? error.status : 400;
  return json({ error: message }, { status });
}
