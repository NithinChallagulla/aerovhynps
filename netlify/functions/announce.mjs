import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { snapshot } from "../drive.mjs";
import { subscriptions, validSub, sendAlert } from "../services.mjs";

export default async function announce(req) {
  if (req.method !== "POST" || new URL(req.url).hostname !== "erp.aerovhyn.in" ||
      createHash("sha256").update(req.headers.get("authorization") || "").digest("hex") !== "e6692a9a5331036465c56e2c668e830ed9519fe077a06c4f39e348897b06c85b")
    return new Response(null, {status: 403});
  const store = getStore({ name: "announcements", consistency: "strong" });
  const key = "multi-device-v1";
  const previous = await store.get(key, { type: "json" });
  if (previous) return Response.json(previous);
  const db = (await snapshot()).records["workspace.json"];
  const users = Object.values(db.users).filter(u => !u.disabled);
  const devices = new Map();
  let registered = 0;
  for (const user of users) {
    const subs = subscriptions(user).filter(validSub);
    if (subs.length) registered++;
    for (const sub of subs) devices.set(sub.endpoint, sub);
  }
  if (devices.size && !db.vapid) throw Error("Push unavailable");
  const claim = await store.setJSON(key, {state:"sending"}, { onlyIfNew: true });
  if (!claim.modified) return Response.json({state:"sending"});
  const results = await Promise.all([...devices.values()].map(sub =>
    sendAlert(db.vapid, sub, "Workspace update available")));
  const report = { state:"complete", active:users.length, registered,
    devices:devices.size, accepted:results.filter(Boolean).length };
  await store.setJSON(key, report);
  return Response.json(report);
}
