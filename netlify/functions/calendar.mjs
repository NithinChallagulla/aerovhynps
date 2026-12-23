import { createHmac } from "node:crypto";
import { snapshot } from "../drive.mjs";

function signature(token) {
  return createHmac("sha256", process.env.AEROVHYN_DRIVE_SECRET)
    .update("calendar:" + token).digest("hex");
}
export function calendarPath(token) {
  return "/.netlify/functions/calendar?key=" + token + "." + signature(token);
}

function fold(line) {
  let result = "", length = 0;
  for (const char of line) {
    const bytes = Buffer.byteLength(char);
    if (length + bytes > 75) {
      result += "\r\n ";
      length = 1;
    }
    result += char;
    length += bytes;
  }
  return result;
}
const escapeText = value => String(value).replace(/\\/g, "\\\\")
  .replace(/\r\n?|\n/g, "\\n").replace(/[,;]/g, "\\$&");

export async function feed(req, read = snapshot) {
  const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };
  const denied = () => new Response(null, { status: 404, headers });
  const key = new URL(req.url).searchParams.get("key") || "";
  if (!["GET", "HEAD"].includes(req.method) || !/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(key))
    return denied();
  const [token, mac] = key.split(".");
  if (signature(token) !== mac) return denied();
  const { records } = await read();
  const db = records["workspace.json"];
  const member = Object.entries(db.users).find(([, u]) => u.calendarToken === token);
  if (!member || member[1].disabled || member[1].pending) return denied();
  const [id, user] = member;
  const admin = id === "admin" || user.role === "admin";
  const tasks = db.files ? [...Object.values(db.files).flatMap(k => records[k].tasks),
    ...(db.unassigned ?? [])] : db.tasks;
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Aerovhyn//ERP//EN",
    "CALSCALE:GREGORIAN", "X-WR-CALNAME:Aerovhyn deadlines"];
  const stamp = new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  for (const t of tasks) {
    if ((!admin && t.owner !== id) || t.stage === "Done" || !/^\d{4}-\d\d-\d\d$/.test(t.due)) continue;
    const owner = admin ? " · " + (db.users[t.owner]?.name || "Unassigned") : "";
    lines.push("BEGIN:VEVENT", "UID:" + escapeText(t.id) + "@erp.aerovhyn.in",
      "DTSTAMP:" + stamp, "DTSTART;VALUE=DATE:" + t.due.replaceAll("-", ""),
      "SUMMARY:" + escapeText(t.title + owner), "CLASS:PRIVATE", "TRANSP:TRANSPARENT",
      "URL:https://erp.aerovhyn.in/?open=Tasks", "END:VEVENT");
  }
  lines.push("END:VCALENDAR", "");
  headers["Content-Type"] = "text/calendar; charset=utf-8";
  return new Response(req.method === "HEAD" ? null : lines.map(fold).join("\r\n"), { headers });
}
export default req => feed(req);
