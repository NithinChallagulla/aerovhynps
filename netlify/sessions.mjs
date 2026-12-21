import { createHash } from "node:crypto";

const digest = value => createHash("sha256").update(value).digest("hex");
const generation = u => digest(u.verifier + ":" + (u.sessionEpoch ?? 0));
const gap = 90000;

export async function recordSession(store, action, id, user, token, issued, tab = "default", now = Date.now()) {
  const key = token && digest(token);
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await store.getWithMetadata("recent", { type: "json" });
    const rows = current?.data ?? [];
    let row = rows.find(r => r.key === key && r.id === id);
    if (action === "login" || (!row && action !== "password")) {
      row = { id, login: action === "login" ? now : null, seen: now, duration: 0 };
      rows.unshift(row);
    }
    if (!row || row.logout) return;
    // Several tabs may share one cookie. Count their visible intervals only once.
    const tabs = (row.tabs ?? []).filter(t => now - t.seen <= gap);
    if (action === "heartbeat" && tabs.some(t => t.id === tab && now - t.seen < 15000)) return;
    row.tabs = tabs.filter(t => t.id !== tab);
    if (action === "heartbeat") row.tabs.unshift({ id: tab, seen: now });
    row.tabs = row.tabs.slice(0, 20);
    const elapsed = Math.max(0, now - row.seen);
    if (!row.paused && elapsed <= gap) row.duration += elapsed;
    row.seen = Math.max(now, row.seen);
    row.paused = action === "pause" && !row.tabs.length;
    row.key = issued ? digest(issued) : key;
    row.generation = generation(user);
    if (issued || !row.expiry) {
      const session = issued || token;
      row.expiry = session.startsWith("v1.")
        ? JSON.parse(Buffer.from(session.split(".")[1], "base64url")).exp
        : user.expiry;
    }
    if (action === "logout") row.logout = now;
    const result = await store.setJSON("recent", rows.slice(0, 300),
      current ? { onlyIfMatch: current.etag } : { onlyIfNew: true });
    if (result.modified) return;
  }
  throw Error("Session log busy");
}

export async function sessionReport(store, users, now = Date.now()) {
  const rows = await store.get("recent", { type: "json" }) ?? [];
  return rows.map(({ id, login, seen, duration, logout, paused, generation: version, expiry }) => {
    const user = users[id];
    const status = logout ? "Signed out"
      : !user || user.disabled || version !== generation(user) ? "Revoked"
      : now >= expiry ? "Expired"
      : paused || now - seen > gap ? "Offline" : "Online";
    return { id, login, seen, duration, logout, status };
  });
}
