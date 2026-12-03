export async function POST() {
  const response = Response.redirect(new URL("/", process.env.APP_URL || "http://localhost:3000"));
  response.headers.append("set-cookie", "hosts_hub_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0");
  return response;
}
