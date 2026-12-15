import { getStore } from "@netlify/blobs";
import { randomBytes, randomUUID, scryptSync, createHash } from "node:crypto";
import initial from "../users.json" with { type: "json" };
const hash = (s) => createHash("sha256").update(s).digest("hex");
const stages = ["To do", "In progress", "Blocked", "In review", "Done"];
const check = (ok, error = "Access denied", status = 403) => {
  if (!ok) throw { error, status };
};
export default (req) =>
  handle(req, getStore({ name: "workspace", consistency: "strong" }));
export async function handle(req, store) {
  let cookie;
  const reply = (data, status = 200) =>
    Response.json(data, {
      status,
      headers: {
        "Cache-Control": "no-store",
        ...(cookie ? { "Set-Cookie": cookie } : {}),
      },
    });
  try {
    check(
      req.method === "POST" &&
        req.headers.get("content-type") === "application/json",
    );
    const raw = await req.text();
    check(raw.length < 20000, "Request too large", 400);
    const b = JSON.parse(raw),
      a = b.action;
    const record = await store.getWithMetadata("workspace.json", {
      type: "json",
    });
    const d = record?.data ?? {
      users: structuredClone(initial),
      projects: [],
      tasks: [],
      updates: [],
      history: [],
      rev: 0,
    };
    // Retain historical author IDs and leave legacy tasks for admin reassignment.
    if (Object.keys(d.users).some((key) => /^intern[1-4]$/.test(key))) {
      d.users = { ...structuredClone(initial), admin: d.users.admin };
      d.rev++;
    }
    // Only initialize the new account once, preserving later admin changes.
    const addingVijay = !Object.hasOwn(d.users, "vijay");
    if (addingVijay) d.users.vijay = structuredClone(initial.vijay);
    const users = d.users,
      token = req.headers.get("cookie")?.match(/(?:^|; *)av=([a-f0-9]+)/)?.[1];
    let id = Object.keys(users).find(
      (k) =>
        token &&
        users[k].session === hash(token) &&
        users[k].expiry > Date.now(),
    );
    const setCookie = (v, age) =>
      (cookie =
        "av=" +
        v +
        "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=" +
        age);
    if (a === "login") {
      id = String(b.user).trim().toLowerCase();
      check(
        Object.hasOwn(users, id) &&
          !users[id].disabled &&
          scryptSync(String(b.password), users[id].salt ?? id, 32).toString(
            "hex",
          ) === users[id].hash,
        "Incorrect credentials or inactive account",
        401,
      );
      const secret = randomBytes(32).toString("hex");
      Object.assign(users[id], {
        session: hash(secret),
        expiry: Date.now() + 43200000,
      });
      setCookie(secret, 43200);
    }
    check(id && !users[id].disabled, "Please sign in", 401);
    const admin = id === "admin",
      now = new Date().toISOString();
    const field = (key, max = 200, optional = false) => {
      let v = String(b[key] ?? "").trim();
      check((optional || v) && v.length <= max, "Check " + key, 400);
      return v;
    };
    const entry = { id: randomUUID(), by: id, time: now };
    const members = Object.keys(users).filter((k) => k !== "admin");
    const previous = {};
    if (d.files) {
      const parts = await Promise.all(
        members.map(async (k) => {
          if (addingVijay && k === "vijay") return [];
          const part = await store.get(d.files[k], { type: "json" });
          check(part, "Assignments changed. Refresh and retry.", 409);
          previous[k] = JSON.stringify(part);
          return part.tasks;
        }),
      );
      d.tasks = [...parts.flat(), ...(d.unassigned ?? [])].sort((x, y) =>
        y.time.localeCompare(x.time),
      );
    }
    const assignments = (k) => {
      const tasks = d.tasks.filter((t) => t.owner === k);
      const projects = d.projects.filter(
        (p) => p.owner === k || tasks.some((t) => t.project === p.id),
      );
      return { tasks, projects };
    };
    let label = "";
    if (!["load", "login", "logout"].includes(a)) {
      check(b.rev === d.rev, "Workspace changed. Refresh and try again.", 409);
      const t = d.tasks.find((x) => x.id === b.id);
      if (a === "update") {
        d.updates.unshift({ ...entry, text: field("text", 3000) });
        label = admin ? "Posted an announcement" : "Shared a check-in";
      } else if (a === "remove" && b.kind === "updates") {
        const post = d.updates.find((u) => u.id === b.id);
        check(post && (admin || post.by === id));
        d.updates = d.updates.filter((u) => u !== post);
        label = "Deleted an update";
      } else if (a === "comment" || a === "stage") {
        check(t && (admin || t.owner === id));
        if (a === "comment") {
          t.comments.push({ ...entry, text: field("text", 3000) });
          label = "Commented on " + t.title;
        } else {
          check(
            stages.includes(b.stage) &&
              (admin || ![b.stage, t.stage].includes("Done")),
          );
          t.stage = b.stage;
          label = t.title + " → " + b.stage;
        }
      } else {
        check(admin);
        if (a === "person") {
          check(Object.hasOwn(users, b.user) && b.user !== "admin");
          let u = users[b.user];
          u.name = field("name", 50);
          u.disabled = !!b.disabled;
          if (u.disabled) delete u.session;
          if (b.password) {
            check(b.password.length >= 14, "Use at least 14 characters", 400);
            u.hash = scryptSync(b.password, u.salt ?? b.user, 32).toString(
              "hex",
            );
            delete u.session;
          }
          label = "Updated " + b.user;
        } else if (a === "project") {
          check(!b.owner || members.includes(b.owner));
          const p = {
            owner: b.owner || "",
            title: field("title"),
            description: field("description", 3000, true),
          };
          if (b.id)
            Object.assign(
              d.projects.find((x) => x.id === b.id),
              p,
            );
          else d.projects.unshift({ ...entry, ...p });
          label = "Saved project " + p.title;
        } else if (a === "task") {
          check(
            Object.hasOwn(users, b.owner) &&
              b.owner !== "admin" &&
              (!b.project || d.projects.some((x) => x.id === b.project)),
          );
          check(
            ["High", "Normal", "Low"].includes(b.priority) &&
              /^\d{4}-\d\d-\d\d$/.test(b.due),
            "Check deadline and priority",
            400,
          );
          const data = {
            title: field("title"),
            description: field("description", 3000, true),
            owner: b.owner,
            priority: b.priority,
            due: b.due,
            project: b.project,
          };
          if (t) Object.assign(t, data);
          else
            d.tasks.unshift({
              ...entry,
              ...data,
              stage: stages[0],
              comments: [],
            });
          label = "Assigned " + data.title + " to " + users[data.owner].name;
        } else if (a === "remove") {
          check(["tasks", "projects"].includes(b.kind));
          check(
            !d.tasks.some((x) => x.project === b.id),
            "Move the project tasks first",
            400,
          );
          const item = d[b.kind].find((x) => x.id === b.id);
          check(item);
          label = "Removed " + (item.title || "post");
          d[b.kind] = d[b.kind].filter((x) => x !== item);
        } else check(false);
      }
      d.history.unshift({ ...entry, text: label });
      d.history.length = Math.min(300, d.history.length);
      d.rev++;
    }
    if (a === "logout") {
      delete users[id].session;
      setCookie("", 0);
    }
    if (a !== "load") {
      // Commit immutable assignment files together via one conditional index write.
      const files = { ...d.files },
        created = [],
        retired = [];
      await Promise.all(
        members.map(async (k) => {
          const part = assignments(k);
          if (previous[k] === JSON.stringify(part)) return;
          const key = "assignments/" + k + "/" + randomUUID() + ".json";
          await store.setJSON(key, part);
          created.push(key);
          if (files[k]) retired.push(files[k]);
          files[k] = key;
        }),
      );
      const { tasks, ...index } = d;
      index.files = files;
      index.unassigned = tasks.filter((t) => !members.includes(t.owner));
      const result = await store.setJSON(
        "workspace.json",
        index,
        record ? { onlyIfMatch: record.etag } : { onlyIfNew: true },
      );
      await Promise.allSettled(
        (result.modified ? retired : created).map((key) => store.delete(key)),
      );
      if (!result.modified)
        return reply({ error: "Concurrent update. Refresh and retry." }, 409);
    }
    if (a === "logout") return reply({});
    return reply({
      rev: d.rev,
      updates: d.updates,
      projects: admin ? d.projects : assignments(id).projects,
      id,
      users: Object.fromEntries(
        Object.entries(users).map(([k, u]) => [
          k,
          { name: u.name, disabled: u.disabled },
        ]),
      ),
      tasks: d.tasks.filter((t) => admin || t.owner === id),
      history: admin ? d.history : [],
    });
  } catch (e) {
    return reply(
      { error: e.error || "Unable to process request" },
      e.status || 500,
    );
  }
}
