import {
  randomUUID,
  randomBytes,
  createCipheriv,
  createDecipheriv,
  createHash,
} from "node:crypto";
import { saveMedia, discard } from "./services.mjs";
export const PART = 3 * 1024 ** 2,
  MAX = 2 * 1024 ** 3;
const invalid = () => {
  throw {
    status: 400,
    error: "Invalid or incomplete upload. Choose a file up to 2 GB.",
  };
};
function key() {
  const secret = process.env.AEROVHYN_DRIVE_SECRET;
  if (!secret) throw Error("No server key");
  return createHash("sha256")
    .update("attachment-receipts:" + secret)
    .digest();
}
function seal(value) {
  const iv = randomBytes(12),
    c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(value)), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url");
}
function open(ticket) {
  try {
    const b = Buffer.from(ticket, "base64url"),
      c = createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
    c.setAuthTag(b.subarray(12, 28));
    return JSON.parse(
      Buffer.concat([c.update(b.subarray(28)), c.final()]).toString(),
    );
  } catch {
    invalid();
  }
}
function validate(f) {
  if (
    !f ||
    !Number.isSafeInteger(f.size) ||
    f.size <= 0 ||
    f.size > MAX ||
    typeof f.upload !== "string" ||
    !/^[-a-f0-9]{36}$/.test(f.upload) ||
    typeof f.type !== "string"
  )
    invalid();
  return Math.ceil(f.size / PART);
}
export async function stagePart(store, who, f) {
  const count = validate(f),
    i = f.index;
  if (
    !Number.isInteger(i) ||
    i < 0 ||
    i >= count ||
    typeof f.data !== "string" ||
    Buffer.from(f.data, "base64").length !== Math.min(PART, f.size - i * PART)
  )
    invalid();
  const part = await saveMedia(store, randomUUID(), {
    type: f.type,
    data: f.data,
    name: "part",
  });
  delete part.name;
  return {
    ticket: seal({
      who,
      upload: f.upload,
      size: f.size,
      i,
      part,
      expires: Date.now() + 86400000,
    }),
  };
}
export function assemble(d, who, f) {
  const count = validate(f);
  if (!Array.isArray(f.tickets) || f.tickets.length !== count) invalid();
  const now = Date.now();
  d.uploaded = Object.fromEntries(
    Object.entries(d.uploaded || {}).filter(([, expires]) => expires > now),
  );
  if (d.uploaded[f.upload])
    throw {
      status: 409,
      error: "This file was already sent. Refresh Updates.",
    };
  const parts = f.tickets.map((ticket, i) => {
    const r = open(ticket);
    if (
      r.who !== who ||
      r.upload !== f.upload ||
      r.size !== f.size ||
      r.i !== i ||
      r.part?.type !== f.type ||
      r.expires <= now
    )
      invalid();
    return r.part;
  });
  d.uploaded[f.upload] = now + 86400000;
  if (count === 1) return { ...parts[0], name: String(f.name || "attachment").slice(0, 140) };
  return {
    parts,
    name: String(f.name || "attachment").slice(0, 140),
    size: f.size,
    type: f.type,
  };
}
export function cleanupTickets(who, media) {
  return media.parts.map((part) =>
    seal({ remove: part.drive, who, expires: Date.now() + 86400000 }),
  );
}
export async function cleanup(store, who, ticket) {
  const r = open(ticket);
  if (!r.remove || r.who !== who || r.expires < Date.now()) invalid();
  await discard(store, { drive: r.remove });
}
