import { sameOrigin } from "@/lib/auth";
import { failure } from "@/lib/http";

export async function POST(request: Request) {
  try { sameOrigin(request); } catch (error) { return failure(error); }
  const response = new Response(null, { status: 303, headers: { Location: new URL("/", process.env.APP_URL || request.url).toString(), "Cache-Control": "no-store" } });
  response.headers.append("set-cookie", "hosts_hub_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0");
  return response;
}
