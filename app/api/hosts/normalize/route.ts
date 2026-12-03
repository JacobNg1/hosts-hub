import { requireActor } from "@/lib/auth";
import { parseHosts, normalizeHosts, serializeHosts } from "@/lib/hosts";
import { failure, json, readText } from "@/lib/http";

export async function POST(request: Request) {
  try {
    await requireActor(request, "write");
    const original = parseHosts(await readText(request));
    const document = normalizeHosts(original);
    const names = new Map<string, Set<string>>();
    for (const line of document) if (line.kind === "entry") for (const name of line.names) {
      const ips = names.get(name.toLowerCase()) || new Set<string>();
      ips.add(line.ip); names.set(name.toLowerCase(), ips);
    }
    return json({ content: serializeHosts(document), warnings: [...names].filter(([, ips]) => ips.size > 1).map(([name]) => `${name} 对应多个 IP，已保留，请确认是否符合预期`) });
  } catch (error) { return failure(error); }
}
