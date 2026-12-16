import assert from "node:assert/strict";
import { createHash } from "node:crypto";
export function mockDrive(get) {
  process.env.AEROVHYN_DRIVE_URL="https://script.google.com/macros/s/mock/exec";
  const drive = new Map();
  globalThis.fetch = async (url, opts) => {
    assert.match(url, /script.google.com/);
    const { ticket, payload } = JSON.parse(opts.body);
    const permit = await get("permits/" + ticket);
    assert.equal(
      permit.digest,
      createHash("sha256").update(payload).digest("base64"),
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

