import {
  stagePart,
  assemble,
  MAX,
  PART,
  cleanup,
  cleanupTickets,
} from "./netlify/parts.mjs";
import { mockDrive } from "./mock-drive.mjs";
import { readMedia } from "./netlify/services.mjs";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
const drive = mockDrive();
const f = {
  type: "video/mp4",
  name: "boundary.mp4",
  upload: randomUUID(),
  size: MAX,
  tickets: [],
};
await assert.rejects(
  stagePart(null, "user", { ...f, size: MAX + 1, index: 0, data: "AA==" }),
  (e) => e.status === 400,
);
const digest = createHash("sha256");
const full = Buffer.alloc(PART, 11).toString("base64");
for (let i = 0; i < Math.ceil(MAX / PART); i++) {
  const data =
    (i + 1) * PART <= MAX
      ? full
      : Buffer.alloc(MAX % PART, 42).toString("base64");
  const { ticket } = await stagePart(null, "user", { ...f, index: i, data });
  f.tickets.push(ticket);
  if (i === 0 || i === Math.floor(MAX / PART))
    digest.update([...drive.values()][0]);
  drive.clear();
}
assert.throws(() => assemble({}, "other", f));
assert.throws(() =>
  assemble({}, "user", { ...f, tickets: f.tickets.slice(1) }),
);
const workspace = {};
const media = assemble(workspace, "user", f);
assert.equal(
  media.parts.reduce((sum, p) => sum + p.size, 0),
  2147483648,
);
assert.throws(() => assemble(workspace, "user", f));
console.log(
  media.parts.length,
  "parts, 2 GiB accepted, oversize, access, replay and completeness checks passed",
);
