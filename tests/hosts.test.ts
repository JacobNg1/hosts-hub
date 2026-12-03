import assert from "node:assert/strict";
import { parseHosts, serializeHosts, validateDocument } from "../lib/hosts";

const document = parseHosts("# managed\n127.0.0.1 localhost localhost.localdomain # loopback\n\ninvalid line\n");
assert.equal(document.filter((line) => line.kind === "entry").length, 1);
assert.equal(document.filter((line) => line.kind === "comment").length, 1);
assert.equal(document.filter((line) => line.kind === "blank").length, 2);
assert.match(serializeHosts(document, "windows"), /\r\n/);
assert.match(serializeHosts(document, "linux"), /127\.0\.0\.1\tlocalhost/);
assert.throws(() => validateDocument([{ id: "bad", kind: "entry", ip: "not-an-ip", names: ["localhost"] }]), /格式无效/);
assert.throws(() => parseHosts("x".repeat(1024 * 1024 + 1)), /不能超过/);
console.log("Hosts parser tests passed");
