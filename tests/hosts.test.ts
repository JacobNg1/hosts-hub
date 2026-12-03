import assert from "node:assert/strict";
import { parseHosts, serializeHosts, validateDocument } from "../lib/hosts";

const document = parseHosts("# managed\n127.0.0.1 localhost localhost.localdomain # loopback\n\ninvalid line\n");
assert.equal(document.filter((line) => line.kind === "entry").length, 1);
assert.equal(document.filter((line) => line.kind === "comment").length, 1);
assert.equal(document.filter((line) => line.kind === "blank").length, 2);
assert.match(serializeHosts(document, "windows"), /\r\n/);
assert.match(serializeHosts(document, "linux"), /127\.0\.0\.1\tlocalhost/);
assert.throws(() => validateDocument([{ id: "bad", kind: "entry", ip: "not-an-ip", names: ["localhost"] }]), (error: unknown) => error instanceof Response && error.status === 400);
assert.throws(() => parseHosts("x".repeat(1024 * 1024 + 1)), (error: unknown) => error instanceof Response && error.status === 413);
console.log("Hosts parser tests passed");

const { normalizeHosts } = await import("../lib/hosts");
const cleaned = normalizeHosts(parseHosts("\uFEFF127.0.0.1 LocalHost\r\n127.0.0.1 localhost # note\r\n10.0.0.1 localhost\r\n"));
assert.equal(cleaned.filter((line) => line.kind === "entry").length, 2);
assert.match(serializeHosts(cleaned), /# note/);
for (const platform of ["linux", "mac", "bsd"] as const) assert.equal(serializeHosts(cleaned, platform).includes("\r"), false);
assert.throws(() => validateDocument([{ id: "x", kind: "raw", raw: "line\nother" }]), (error: unknown) => error instanceof Response && error.status === 400);
