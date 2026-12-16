import * as webpush from "web-push";
import {
  createHash,
  randomBytes,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
const types = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/ogg": "ogg",
  "audio/webm": "webm",
  "application/pdf": "pdf",
};

async function drive(store, op, id, bytes) {
  const endpoint =
    process.env.AEROVHYN_DRIVE_URL ||
    "https://script.google.com/macros/s/AKfycbzkb0iK1Z77hNCVALa30wM1MYRiItOSOD6m-C_ta70pn7u-kcZ0yCvHiLbG0v2GMNdk/exec";
  if (!endpoint)
    throw {
      status: 424,
      error:
        "Google Drive authorization pending. You can still send text updates.",
    };
  const payload = JSON.stringify({ op, id, data: bytes?.toString("base64") });
  const ticket = randomBytes(32).toString("hex"),
    key = "permits/" + ticket;
  const digest = createHash("sha256").update(payload).digest("base64");
  const grant = await store.setJSON(
    key,
    { digest, until: Date.now() + 45000 },
    { onlyIfNew: true },
  );
  if (!grant.modified) throw Error("Ticket error");
  try {
    const r = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticket, payload }),
      signal: AbortSignal.timeout(18000),
    });
    const result = await r.json();
    if (!r.ok || !result.ok) throw Error("Drive unavailable");
    return result;
  } catch {
    throw { status: 424, error: "Google Drive unavailable. Please retry." };
  } finally {
    await store.delete(key).catch(() => {});
  }
}
export async function saveMedia(store, id, file) {
  if (!Object.hasOwn(types, file.type) || typeof file.data !== "string")
    throw { status: 400, error: "Unsupported file format" };
  const bytes = Buffer.from(file.data, "base64");
  if (!bytes.length || bytes.length > 3145728)
    throw { status: 400, error: "Choose a file up to 3 MB" };
  const key = randomBytes(32),
    iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(bytes), cipher.final()]);
  const media = {
    type: file.type,
    size: bytes.length,
    name: String(file.name || "attachment").slice(0, 140),
    secret: key.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };

  media.drive = (await drive(store, "put", id, body)).id;
  if (!media.drive) throw Error("Missing Drive file");
  return media;
}
export async function readMedia(store, m) {
  const body = m.drive
    ? Buffer.from((await drive(store, "get", m.drive)).data, "base64")
    : await store.get(m.blob, { type: "arrayBuffer" });
  const decrypt = createDecipheriv(
    "aes-256-gcm",
    Buffer.from(m.secret, "base64"),
    Buffer.from(m.iv, "base64"),
  );
  decrypt.setAuthTag(Buffer.from(m.tag, "base64"));
  const data = Buffer.concat([
    decrypt.update(Buffer.from(body)),
    decrypt.final(),
  ]);
  return new Response(data, {
    headers: {
      "Content-Type": m.type,
      "Content-Disposition":
        'attachment; filename="attachment.' + types[m.type] + '"',
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'",
    },
  });
}
export async function discard(store, m) {
  if (!m) return;

  if (m.drive) await drive(store, "delete", m.drive);
  else await store.delete(m.blob);
}
export const keys = () => webpush.generateVAPIDKeys();
export function validSub(s) {
  if (
    typeof s?.endpoint !== "string" ||
    s.endpoint.length > 2048 ||
    !/^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com)\//.test(
      s.endpoint,
    )
  )
    return false;
  return /^[\w-]{87}$/.test(s.keys?.p256dh) && /^[\w-]{22}$/.test(s.keys?.auth);
}
export async function deliver(d, targets, actor, topic) {
  if (!d.vapid) return;
  await Promise.allSettled(
    [...new Set(targets)].map(async (k) => {
      const u = d.users[k];
      if (!u?.push || u.disabled || k === actor) return;
      await webpush.sendNotification(u.push, JSON.stringify({ topic }), {
        vapidDetails: { subject: "https://erp.aerovhyn.in", ...d.vapid },
        TTL: 3600,
        timeout: 4000,
      });
    }),
  );
}
