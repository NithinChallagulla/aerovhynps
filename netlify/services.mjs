import * as webpush from "web-push";
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
const folder = "1GF2Bxn1x0BMPr1slEjyCawb1iSYXve_y";
const drive = "https://www.googleapis.com/drive/v3/files/";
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
async function token() {
  const {
    GOOGLE_CLIENT_ID: client_id,
    GOOGLE_CLIENT_SECRET: client_secret,
    GOOGLE_REFRESH_TOKEN: refresh_token,
  } = process.env;
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id,
      client_secret,
      refresh_token,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(4500),
  });
  if (!r.ok) throw Error("Google authorization failed");
  return { Authorization: "Bearer " + (await r.json()).access_token };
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
  if (process.env.GOOGLE_REFRESH_TOKEN) {
    try {
      const headers = await token();
      const boundary = "av" + id;
      const data = Buffer.concat([
        Buffer.from(
          "--" +
            boundary +
            "\r\nContent-Type: application/json\r\n\r\n" +
            JSON.stringify({ name: id + ".enc", parents: [folder] }) +
            "\r\n--" +
            boundary +
            "\r\nContent-Type: application/octet-stream\r\n\r\n",
        ),
        body,
        Buffer.from("\r\n--" + boundary + "--\r\n"),
      ]);
      const r = await fetch(
        "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true",
        {
          method: "POST",
          headers: {
            ...headers,
            "Content-Type": "multipart/related; boundary=" + boundary,
          },
          body: data,
          signal: AbortSignal.timeout(9000),
        },
      );
      if (r.ok) {
        media.drive = (await r.json()).id;
        if (media.drive) return media;
      }
    } catch {
      console.warn("Drive unavailable. Using private storage.");
    }
  }
  media.blob = "media/" + id;
  await store.set(media.blob, body);
  return media;
}
export async function readMedia(store, m) {
  let body;
  if (m.drive) {
    const r = await fetch(drive + m.drive + "?alt=media", {
      headers: await token(),
    });
    if (!r.ok) throw Error("Drive unavailable");
    body = await r.arrayBuffer();
  } else body = await store.get(m.blob, { type: "arrayBuffer" });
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
  if (m.drive) {
    const r = await fetch(drive + m.drive + "?supportsAllDrives=true", {
      method: "DELETE",
      headers: await token(),
    });
    if (!r.ok && r.status !== 404) throw Error("Drive deletion failed");
  } else await store.delete(m.blob);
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

