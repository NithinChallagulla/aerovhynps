import { mockDrive } from "./mock-drive.mjs";
import { handle } from "./netlify/functions/api.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
let db,
  version = 0,
  rev = 0;
const files = new Map();
const driveFiles = mockDrive((k) => files.get(k));
let log;
const store = {
  sessions: {
    getWithMetadata: async () => structuredClone(log),
    get: async () => structuredClone(log?.data),
    setJSON: async (_, data, opts) => {
      assert(log ? opts.onlyIfMatch === log.etag : opts.onlyIfNew);
      log = { data: structuredClone(data), etag: String(Number(log?.etag ?? 0) + 1) };
      return { modified: true };
    },
  },
  set: async (k, v) => files.set(k, v),
  get: async (key) => structuredClone(files.get(key)),
  delete: async (key) => files.delete(key),
  getWithMetadata: async () => structuredClone(db),
  setJSON: async (key, data, opts) => {
    if (key !== "workspace.json") {
      files.set(key, structuredClone(data));
      return { modified: true };
    }
    assert(db ? opts.onlyIfMatch === db.etag : opts.onlyIfNew);
    db = { data: structuredClone(data), etag: String(++version) };
    return { modified: true };
  },
};
async function call(cookie, action, data = {}, code = 200) {
  const r = await handle(
    new Request("https://example.org", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ action, rev, ...data }),
    }),
    store,
  );
  const result = await r.json();
  assert.equal(r.status, code, JSON.stringify(result));
  assert(!JSON.stringify(result).includes('"hash"'));
  rev = result.rev ?? rev;
  return code === 200 && ["password", "login"].includes(action)
    ? r.headers.get("set-cookie")
    : result;
}
const passwords = Object.fromEntries(
  fs
    .readFileSync(process.argv[2], "utf8")
    .trim()
    .split(/\r?\n/)
    .map((l) => l.split(/\s+/)),
);
async function login(user) {
  const password = passwords[user];
  const token = await call("", "login", { user, password });
  if (user === "admin") {
    assert.equal((await call(token, "session")).id, "admin");
    await call(token, "password", { password, next: "001122" }, 400);
    return token;
  }
  const pending = await call(token, "load");
  assert.equal(pending.pending, true);
  assert.equal(pending.id, user);
  await call(token, "update", { text: "blocked" }, 403);
  await call(token, "password", { password, next: "short" }, 400);
  const next = user === "taran" ? "001122" : "Unique long test phrase " + user;
  const updated = await call(token, "password", { password, next });
  await call(token, "load", {}, 401);
  await call("", "login", { user, password }, 401);
  await call(updated, "password", { password: next, next }, 400);
  return updated;
}
assert.deepEqual(await call("", "session"), { signedOut: true });
await call("", "load", {}, 401);
const a = await login("admin"),
  i = await login("taran"),
  j = await login("mithilesh");
await call(i, "sessions", {}, 403);
await call(i, "heartbeat");
const report = (await call(a, "sessions")).sessions;
assert.equal(report.filter(r => r.id === "taran").length, 1);
assert.equal(report.find(r => r.id === "taran").status, "Online");
assert(!("key" in report[0]));
await login("pranav");
await login("rithesh");
const project = (await call(a, "project", { title: "Launch" })).projects[0].id;
const id = (
  await call(a, "task", {
    project,
    owner: "taran",
    priority: "High",
    title: "Draft",
    due: "2030-01-01",
  })
).tasks[0].id;
assert.equal((await call(j, "load")).tasks.length, 0);
// Simulate an existing four-intern workspace.
files.delete(db.data.files.vijay);
delete db.data.files.vijay;
delete db.data.users.vijay;
const existing = structuredClone(db.data.files);
const v = await login("vijay");
const view = await call(v, "load");
assert.equal(view.users.vijay.name, "Vasadi Vijay Kumar Dass");
assert.deepEqual(view.tasks, []);
assert.deepEqual(view.projects, []);
for (const [user, key] of Object.entries(existing))
  assert.equal(db.data.files[user], key);
assert.equal(files.size, 5);
assert.equal(files.get(db.data.files.taran).tasks.length, 1);
assert.equal(files.get(db.data.files.pranav).tasks.length, 0);
assert.equal((await call(j, "load")).projects.length, 0);
assert.equal((await call(i, "load")).projects.length, 1);
const { feed } = await import("./netlify/functions/calendar.mjs");
const calendar = (cookie, mode) => call(cookie, "calendar", { mode });
const readCalendar = path => feed(new Request("https://example.org" + path), async () => ({
  records: { ...Object.fromEntries(files), "workspace.json": db.data },
}));
assert.equal((await calendar(i, "status")).path, null);
const link = (await calendar(i, "enable")).path;
assert.equal((await calendar(i, "enable")).path, link);
assert.equal((await readCalendar(link + "x")).status, 404);
const original = files.get(db.data.files.taran).tasks[0];
const content = await (await readCalendar(link)).text();
assert(content.includes("UID:" + original.id));
assert(content.includes("DTSTART;VALUE=DATE:" + original.due.replaceAll("-", "")));
const otherLink = (await calendar(j, "enable")).path;
assert(!(await (await readCalendar(otherLink)).text()).includes(original.id));
const team = (await calendar(a, "enable")).path;
assert((await (await readCalendar(team)).text()).includes(original.id));
assert(!JSON.stringify(await call(a, "load")).includes("calendarToken"));
await calendar(i, "disconnect");
assert.equal((await readCalendar(link)).status, 404);
const key = await call(i, "pushKey");
assert.equal(key.key.length, 87);
await call(i, "subscribe", { sub: { endpoint: "https://example.org/" } }, 400);
// Exercise registration with synthetic endpoints, never contacting a push provider.
const device = suffix => ({
  endpoint: "https://fcm.googleapis.com/fcm/send/" + suffix,
  keys: { p256dh: "a".repeat(87), auth: "b".repeat(22) },
});
const phone = device("phone"), desktop = device("desktop");
await call(i, "subscribe", { sub: phone });
await call(i, "subscribe", { sub: desktop });
await call(i, "subscribe", { sub: phone });
const registered = await call(i, "load");
assert.equal(registered.alertDevices.length, 2);
assert(!JSON.stringify(registered).includes(phone.endpoint));
const { deliver } = await import("./netlify/services.mjs");
const sent = [];
await deliver(db.data, ["taran", "taran"], "admin", "Tasks", "Hello\n" + "🚀".repeat(200),
  async (_, sub, topic, testId, preview) => sent.push({ endpoint: sub.endpoint, topic, preview }));
assert.equal(sent.length, 2);
assert.equal(sent[0].preview.sender, db.data.users.admin.name);
assert.equal(sent[0].preview.text, "Hello " + "🚀".repeat(153) + "…");
assert.deepEqual(sent.map(s => s.endpoint).sort(), [desktop.endpoint, phone.endpoint]);
await call(i, "unsubscribe", { endpoint: desktop.endpoint });
assert.equal((await call(i, "load")).alertDevices.length, 1);
await call(j, "subscribe", { sub: phone });
assert.equal((await call(i, "load")).alerts, false);
await call(j, "unsubscribe", { endpoint: phone.endpoint });
const small = { upload: crypto.randomUUID(), size: 4, type: "application/pdf", name: "queued.pdf" };
const { ticket } = await call(i, "uploadPart", { file: { ...small, index: 0, data: "JVBERg==" } });
const queued = { file: { ...small, tickets: [ticket] }, text: "Queued", to: "mithilesh" };
await call(j, "update", { ...queued, to: "taran" }, 400);
const uploaded = (await call(i, "update", queued)).updates[0];
assert.equal(uploaded.media.multipart, false);
assert.equal(uploaded.media.name, small.name);
await call(i, "update", queued, 409);
await call(i, "remove", { kind: "updates", id: uploaded.id });
assert.equal(driveFiles.size, 0);
const privatePost = (
  await call(i, "update", {
    to: "mithilesh",
    text: "Personal",
    file: { name: "test.pdf", type: "application/pdf", data: "JVBERg==" },
  })
).updates[0];
assert(!privatePost.media.secret);
assert.equal(privatePost.media.storage, "Drive");
assert.equal(driveFiles.size, 1);

assert.equal((await call(j, "load")).updates[0].id, privatePost.id);
assert(!(await call(a, "load")).updates.some((u) => u.id === privatePost.id));
await call(v, "media", { id: privatePost.id }, 403);
await call(a, "media", { id: privatePost.id }, 403);
const res = await handle(
  new Request("https://example.org", {
    method: "POST",
    headers: { cookie: j, "content-type": "application/json" },
    body: JSON.stringify({ action: "media", id: privatePost.id }),
  }),
  store,
);
assert.equal(await res.text(), "%PDF");
await call(i, "remove", { kind: "updates", id: privatePost.id });
assert(!files.has("media/" + privatePost.id));
const post = (await call(i, "update", { text: "Progress" })).updates[0];
await call(j, "remove", { kind: "updates", id: post.id }, 403);
assert.equal(
  (await call(i, "remove", { kind: "updates", id: post.id })).updates.length,
  0,
);
const other = (await call(j, "update", { text: "Hi" })).updates[0];
await call(a, "remove", { kind: "updates", id: other.id });
await call(a, "project", { title: "Private", owner: "mithilesh" });
assert.equal((await call(j, "load")).projects[0].title, "Private");
assert.equal((await call(i, "load")).projects.length, 1);
await call(j, "comment", { id, text: "test" }, 403);
await call(i, "project", { title: "test" }, 403);
await call(i, "stage", { id, stage: "Done" }, 403);
await call(i, "comment", { id, text: "Ready" });
await call(i, "stage", { id, stage: "In review" });
await call(a, "stage", { id, stage: "Done", rev: 0 }, 409);
await call(a, "stage", { id, stage: "Done" });
assert.equal((await call(i, "load")).tasks[0].stage, "Done");
for (const owner of ["rithesh", "taran"]) {
  await call(a, "task", {
    id,
    project,
    owner,
    priority: "High",
    title: "Draft",
    due: "2030-01-01",
  });
  assert.equal(
    files.get(db.data.files[owner]).tasks[0].comments[0].text,
    "Ready",
  );
  assert.equal(
    files.get(db.data.files[owner === "taran" ? "rithesh" : "taran"]).projects
      .length,
    0,
  );
  assert.equal(files.size, 5);
}
await call(a, "person", { user: "taran", name: "One", disabled: true });
await call(i, "load", {}, 401);
await call(a, "person", { user: ["admin"], name: "Bypass" }, 403);
await call(a, "person", {
  user: "vijay",
  name: "Vijay",
  password: "Testing temporary password",
});
await call(v, "load", {}, 401);
const tmp = await call("", "login", {
  user: "vijay",
  password: "Testing temporary password",
});
assert.equal((await call(tmp, "load")).pending, true);
await call(tmp, "logout");
for (let n = 0; n < 5; n++)
  await call("", "login", { user: "vijay", password: "wrong" }, 401);
await call(
  "",
  "login",
  { user: "vijay", password: "Testing temporary password" },
  429,
);
const reset = { confirm: "clear-five-intern-workspace" };
await call(j, "launchReset", reset, 403);
const clean = await call(a, "launchReset", reset);
for (const k of ["tasks", "projects", "history", "updates"])
  assert.deepEqual(clean[k], []);
assert.equal(files.get(db.data.launchBackup).tasks.length, 1);
await call(a, "launchReset", reset, 403);
await call(j, "load", {}, 401);
const beforeLogin = version;
const secondAdminSession = await call("", "login", { user: "admin", password: passwords.admin });
assert.equal(version, beforeLogin, "Successful sign-in must not write to Drive");
await call(secondAdminSession.replace(/([a-f0-9])(?=;)/, c => c === "0" ? "1" : "0"), "load", {}, 401);
await call(a, "logout");
assert(log.data.some(r => r.id === "admin" && r.logout));
await call(a, "load", {}, 401);
await call(secondAdminSession, "load", {}, 401);

db.data.tasks = files.get(db.data.launchBackup).tasks;
delete db.data.files;
db.data.users = { admin: db.data.users.admin, intern1: { name: "Legacy" } };
await call("", "login", { user: "intern1", password: "invalid" }, 401);
await login("taran");
assert(!db.data.users.intern1);
assert.equal(files.get(db.data.files.taran).tasks.length, 1);

console.log("All checks passed");

// Simulate competing writes against the signed, encrypted Drive adapter.
const { driveStore, commit } = await import("./netlify/drive.mjs");
let remote = { etag: null };
globalThis.fetch = async (url, options) => {
  const { op, expected, data, nonce, parts } = JSON.parse(
    JSON.parse(options.body).payload,
  );
  if (op === "read") return Response.json({ ok: true, ...remote });
  if (expected !== remote.etag)
    return Response.json({ ok: true, modified: false });
  remote = { etag: nonce, data, parts };
  return Response.json({ ok: true, modified: true });
};
const initialRecords = {
  "workspace.json": { files: { one: "assignments/one/1.json" }, rev: 1 },
  "assignments/one/1.json": { tasks: ["private"] },
};
await commit(initialRecords, null, new Set(Object.keys(initialRecords)));
assert(remote.parts.one && !remote.data.includes("private"));
const first = driveStore(),
  second = driveStore();
const index = await first.getWithMetadata("workspace.json");
await second.getWithMetadata("workspace.json");
assert.deepEqual(await first.get(index.data.files.one), { tasks: ["private"] });
const option = { onlyIfMatch: index.etag };
assert(
  (await first.setJSON("workspace.json", { ...index.data, rev: 2 }, option))
    .modified,
);
assert(!(await second.setJSON("workspace.json", index.data, option)).modified);
assert.equal(
  (await driveStore().getWithMetadata("workspace.json")).data.rev,
  2,
);
console.log("Encrypted Drive concurrency checks passed");

const newAdmins = ["nithin", "venkat", "harshini"];
for (const user of newAdmins) {
  const seed = JSON.parse(
    fs.readFileSync(new URL("./netlify/users.json", import.meta.url)),
  )[user];
  assert.equal(seed.role, "admin");
}
import { recordSession, sessionReport } from "./netlify/sessions.mjs";
const account = { verifier: "fixture", expiry: 600000 };
const accounts = { fixture: account };
const event = (action, time, tab = "one") =>
  recordSession(store.sessions, action, "fixture", account, "test", action === "login" ? "test" : null, tab, time);
const latest = async time => (await sessionReport(store.sessions, accounts, time))[0];
await event("login", 1000);
await event("heartbeat", 2000);
await event("heartbeat", 3000, "two");
await event("pause", 4000);
assert.equal((await latest(4000)).status, "Online");
await event("pause", 5000, "two");
assert.equal((await latest(5000)).status, "Offline");
await event("heartbeat", 10000);
await event("heartbeat", 70000);
assert.equal((await latest(70000)).duration, 64000);
assert.equal((await latest(170000)).status, "Offline");
await event("heartbeat", 180000);
assert.equal((await latest(180000)).duration, 64000);
assert.equal((await latest(610000)).status, "Expired");
account.sessionEpoch = 1;
assert.equal((await latest(180000)).status, "Revoked");
console.log("Session timing checks passed");

const { normalizeSubscription } = await import("./netlify/services.mjs");
const padded = {
  endpoint: "https://fcm.googleapis.com/wp/example",
  keys: { p256dh: Buffer.alloc(65, 255).toString("base64"), auth: Buffer.alloc(16, 251).toString("base64") },
};
const normalized = normalizeSubscription(padded);
assert.equal(normalized.keys.p256dh.length, 87);
assert.equal(normalized.keys.auth.length, 22);
assert.deepEqual(normalizeSubscription(normalized), normalized);
assert(normalizeSubscription({ ...padded, endpoint: "https://example.org/wp/example" }).error);
assert(normalizeSubscription({ ...padded, keys: {} }).error);
console.log("Push normalization checks passed");
