import { handle } from "./netlify/functions/api.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
let db,
  version = 0,
  rev = 0;
const store = {
  getWithMetadata: async () => structuredClone(db),
  setJSON: async (_, data, opts) => {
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
  return action === "login" ? r.headers.get("set-cookie") : result;
}
const passwords = Object.fromEntries(
  fs
    .readFileSync(process.argv[2], "utf8")
    .trim()
    .split(/\r?\n/)
    .map((l) => l.split(/\s+/)),
);
const login = (user) => call("", "login", { user, password: passwords[user] });
await call("", "load", {}, 401);
const a = await login("admin"),
  i = await login("taran"),
  j = await login("mithilesh");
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
await call(j, "comment", { id, text: "test" }, 403);
await call(i, "project", { title: "test" }, 403);
await call(i, "stage", { id, stage: "Done" }, 403);
await call(i, "comment", { id, text: "Ready" });
await call(i, "stage", { id, stage: "In review" });
await call(a, "stage", { id, stage: "Done", rev: 0 }, 409);
await call(a, "stage", { id, stage: "Done" });
assert.equal((await call(i, "load")).tasks[0].stage, "Done");
await call(a, "person", { user: "taran", name: "One", disabled: true });
await call(i, "load", {}, 401);
await call(a, "logout");
await call(a, "load", {}, 401);

db.data.users = {admin: db.data.users.admin, intern1: {name:"Legacy"}};
await call("", "login", {user:"intern1",password:"invalid"},401);
await login("taran");
assert(!db.data.users.intern1);
assert.equal(db.data.tasks.length,1);

console.log("All checks passed");
