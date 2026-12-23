import { send } from "./drive.mjs";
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
  return send(op, { id, data: bytes?.toString("base64") });
}
export async function saveMedia(store, id, file) {
  if (!Object.hasOwn(types, file.type) || typeof file.data !== "string")
    throw { status: 400, error: "Unsupported file format" };
  const bytes = Buffer.from(file.data, "base64");
  if (!bytes.length || bytes.length > 3145728)
    throw { status: 400, error: "Invalid upload segment" };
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
  const body = Buffer.from((await drive(store, "get", m.drive)).data, "base64");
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
}
export const keys = () => webpush.generateVAPIDKeys();
function parseEndpoint(endpoint) {
  try { return new URL(endpoint); } catch { return null; }
}
export function normalizeSubscription(sub) {
  const endpoint = sub?.endpoint;
  if (typeof endpoint !== "string" || endpoint.length > 2048)
    return { error: "Missing or oversized push endpoint. Reset this device and retry." };
  const url = parseEndpoint(endpoint);
  if (!url || url.href !== endpoint || url.protocol !== "https:" || url.username || url.password || url.port ||
      !["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"].includes(url.hostname) &&
      !(url.hostname === "jmt17.google.com" && url.pathname.startsWith("/fcm/send/")))
    return { error: "Unsupported push provider: " + (url?.hostname || "unknown") };
  const keys = {};
  for (const [name, size] of [["p256dh", 65], ["auth", 16]]) {
    const value = sub.keys?.[name];
    if (typeof value !== "string" || value.length > 90 ||
        !/^[a-zA-Z0-9_+\/-]+={0,2}$/.test(value) ||
        value.replace(/=+$/, "").length !== Math.ceil(size * 4 / 3))
      return { error: "Invalid " + name + " key. Reset this device and retry." };
    keys[name] = Buffer.from(value, "base64url").toString("base64url");
  }
  return { endpoint, keys };
}
// Read the original single-device format until the next registration.
export function subscriptions(user) {
  return Array.isArray(user?.push) ? user.push : user?.push ? [user.push] : [];
}
export function removeEndpoint(user, endpoint) {
  const remaining = subscriptions(user).filter(s => s.endpoint !== endpoint);
  if (remaining.length) user.push = remaining;
  else delete user.push;
}
export async function sendAlert(vapid, sub, topic, testId, preview) {
  try {
    await webpush.sendNotification(sub, JSON.stringify({ topic, testId, preview }), {
      vapidDetails: { subject: "https://erp.aerovhyn.in", ...vapid },
      TTL: 3600,
      urgency: "high",
      timeout: 8000,
    });
    return true;
  } catch (error) {
    console.warn("Push delivery failed", error.statusCode || error.code || "unknown");
    return false;
  }
}
function snippet(value, limit) {
  const chars = Array.from(value.replace(/\s+/gu, " ").trim());
  return chars.length > limit ? chars.slice(0, limit - 1).join("") + "…" : chars.join("");
}

export async function deliver(d, targets, actor, topic, message, send = sendAlert) {
  if (!d.vapid) return;
  const preview = message ? {
    sender: snippet(d.users[actor].name || actor, 50),
    text: snippet(message, 160),
  } : undefined;
  await Promise.allSettled([...new Set(targets)].flatMap(k => {
    const user = d.users[k];
    if (!user || user.disabled || k === actor) return [];
    return subscriptions(user).map(sub => send(d.vapid, sub, topic, undefined, preview));
  }));
}
