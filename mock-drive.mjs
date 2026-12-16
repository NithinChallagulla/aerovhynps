import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
export function mockDrive(get) {
  process.env.AEROVHYN_DRIVE_SECRET = "0".repeat(64);
  const drive = new Map();
  globalThis.fetch = async (url, opts) => {
    assert.match(url, /script.google.com/);
    const { payload, signature } = JSON.parse(opts.body);
    const signing = createHash("sha256")
      .update("drive:" + process.env.AEROVHYN_DRIVE_SECRET)
      .digest("hex");
    assert.equal(
      signature,
      createHmac("sha256", signing).update(payload).digest("base64"),
    );
    const { op, id, data } = JSON.parse(payload);
    if (op === "put") {
      drive.set(id, data);
      return Response.json({ ok: true, id });
    }
    if (op === "get") return Response.json({ ok: true, data: drive.get(id) });
    if (op === "delete") return Response.json({ ok: drive.delete(id) });
    throw Error("Unexpected action");
  };
  return drive;
}
