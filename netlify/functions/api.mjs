import { getStore } from "@netlify/blobs";
import {
  randomBytes,
  randomUUID,
  timingSafeEqual,
  scryptSync,
  createHash,
} from "node:crypto";
import initial from "../users.json" with { type: "json" };
const hash = (s) => createHash("sha256").update(s).digest("hex");

const derive = (password, salt, strong) =>
  scryptSync(
    password,
    salt,
    32,
    strong ? { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 } : {},
  );
function matches(user, password) {
  return (
    typeof password === "string" &&
    password.length <= 256 &&
    timingSafeEqual(
      derive(password, user.salt, user.strong),
      Buffer.from(user.verifier, "hex"),
    )
  );
}
function replacePassword(user, password, temporary) {
  check(
    typeof password === "string" &&
      password.trim().length >= 15 &&
      password.length <= 256 &&
      new Set(password).size >= 5,
    "Use 15–256 characters with at least five distinct characters.",
    400,
  );
  const prior = {
    salt: user.salt,
    strong: user.strong,
    verifier: user.verifier,
  };
  const history = [prior, ...(user.history ?? [])];
  check(
    !history.some((old) => matches(old, password)),
    "Choose a password you haven't used recently.",
    400,
  );
  user.history = history.slice(0, 4);
  user.salt = randomBytes(16).toString("hex");
  user.strong = true;
  user.verifier = derive(password, user.salt, true).toString("hex");
  user.pending = temporary;
  delete user.auth;
  delete user.failures;
}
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
    const origin = req.headers.get("origin");
    check(!origin || origin === new URL(req.url).origin);
    check(
      !req.headers.has("sec-fetch-site") ||
        req.headers.get("sec-fetch-site") === "same-origin",
    );
    const raw = await req.text();
    check(raw.length < 20000, "Request too large", 400);
    const b = JSON.parse(raw),
      a = b.action==="session"?"load":b.action;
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
    // Retire old hashes and sessions together so earlier builds cannot authorize them.
    for (const [key, user] of Object.entries(d.users)) {
      if (user.hash) {
        user.verifier = user.hash;
        user.salt ??= key;
        user.pending = key !== "admin";
        delete user.hash;
        delete user.session;
      }
    }
    const users = d.users,
      token = req.headers
        .get("cookie")
        ?.match(/(?:^|; *)__Host-av=([a-f0-9]+)/)?.[1];
    let id = Object.keys(users).find(
      (k) =>
        token && users[k].auth === hash(token) && users[k].expiry > Date.now(),
    );
    if(b.action==="session" && (!id||users[id].disabled))return reply({signedOut:true});
    const setCookie = (v, age) =>
      (cookie =
        "__Host-av=" +
        v +
        "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=" +
        age);

    const issue = () => {
      const secret = randomBytes(32).toString("hex");
      const age = users[id].pending ? 900 : 28800;
      users[id].auth = hash(secret);
      users[id].expiry = Date.now() + age * 1000;
      setCookie(secret, age);
    };
    if (a === "login") id = String(b.user).trim().toLowerCase();
    if (a === "login" || a === "password") {
      check(
        typeof b.password === "string" && b.password.length <= 256,
        "Invalid credentials",
        400,
      );
      const u = Object.hasOwn(users, id) ? users[id] : null;
      const invalid = "Incorrect credentials or inactive account";
      check(u && !u.disabled, invalid, 401);
      const last =
        u.failures?.until > Date.now()
          ? u.failures
          : { count: 0, until: Date.now() + 900000 };
      check(last.count < 5, "Too many attempts. Try again in 15 minutes.", 429);
      if (!matches(u, b.password)) {
        u.failures = { ...last, count: last.count + 1 };
        const saved = await store.setJSON(
          "workspace.json",
          d,
          record ? { onlyIfMatch: record.etag } : { onlyIfNew: true },
        );
        check(saved.modified, "Please retry", 409);
        check(false, invalid, a === "login" ? 401 : 400);
      }
      delete u.failures;
      if (a === "password") replacePassword(u, b.next, false);
      issue();
    }
    check(id && !users[id].disabled, "Please sign in", 401);
    if (users[id].pending) {
      if (a === "load") return reply({ pending: true });
      check(["login", "logout"].includes(a), "Change your password first.");
    }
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
    if (!["load", "login", "logout", "password"].includes(a)) {
      check(b.rev === d.rev, "Workspace changed. Refresh and try again.", 409);
      const t = d.tasks.find((x) => x.id === b.id);
      if (a === "launchReset") {
        check(
          admin &&
            !d.launchBackup &&
            b.confirm === "clear-five-intern-workspace" &&
            members.length === 5,
        );
        const key = "private-backups/launch-" + randomUUID() + ".json";
        const { projects, tasks, updates, history, rev } = d;
        const saved = await store.setJSON(
          key,
          { projects, tasks, updates, history, rev, now },
          { onlyIfNew: true },
        );
        check(saved.modified, "Backup failed", 503);
        d.launchBackup = key;
        d.tasks = [];
        d.projects = [];
        d.updates = [];
        d.history = [];
        for (const member of members) delete users[member].auth;
      } else if (a === "update") {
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
          check(
            typeof b.user === "string" &&
              Object.hasOwn(users, b.user) &&
              b.user !== "admin",
          );
          let u = users[b.user];
          u.name = field("name", 50);
          u.disabled = !!b.disabled;
          if (u.disabled) delete u.auth;
          if (b.password) replacePassword(u, b.password, true);
          label = "Updated " + b.user;
        } else if (a === "project") {
          check(
            b.owner === undefined ||
              b.owner === "" ||
              members.includes(b.owner),
          );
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
            typeof b.owner === "string" &&
              Object.hasOwn(users, b.owner) &&
              b.owner !== "admin" &&
              typeof b.project === "string" &&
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
      if (label) d.history.unshift({ ...entry, text: label });
      d.history.length = Math.min(300, d.history.length);
      d.rev++;
    }
    if (a === "logout") {
      delete users[id].auth;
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
      if (!result.modified) {
        cookie = undefined;
        return reply({ error: "Concurrent update. Refresh and retry." }, 409);
      }
    }
    if (a === "logout") return reply({});
    if (users[id].pending) return reply({ pending: true });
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
    cookie = undefined;
    return reply(
      {
        error:
          typeof e.error === "string" && e.status < 500
            ? e.error
            : "Unable to process request",
      },
      e.status || 500,
    );
  }
}
