import { calendarPath } from "./calendar.mjs";
import { stagePart, assemble, cleanup, cleanupTickets } from "../parts.mjs";
import {
  saveMedia,
  readMedia,
  discard,
  deliver,
  normalizeSubscription,
  subscriptions,
  removeEndpoint,
  sendAlert,
  keys,
} from "../services.mjs";

import {
  randomBytes,
  randomUUID,
  timingSafeEqual,
  scryptSync,
  createHash,
  createHmac,
} from "node:crypto";
import initial from "../users.json" with { type: "json" };
const hash = (s) => createHash("sha256").update(s).digest("hex");
// Sessions are signed with the server secret and the current password verifier.
// Changing the password or session epoch invalidates previously issued cookies.
function sessionSignature(payload, user) {
  const secret = process.env.AEROVHYN_DRIVE_SECRET;
  if (!secret || secret.length !== 64) throw Error("Missing production secret");
  return createHmac("sha256", hash("session:" + secret + ":" + user.verifier))
    .update(payload + ":" + (user.sessionEpoch ?? 0)).digest("hex");
}
function sessionToken(id, user, age) {
  const payload = Buffer.from(JSON.stringify({
    id, exp: Date.now() + age * 1000, nonce: randomBytes(12).toString("hex"),
  })).toString("base64url");
  return "v1." + payload + "." + sessionSignature(payload, user);
}
function sessionUser(token, users) {
  if (!token) return;
  if (!token.startsWith("v1.")) {
    // Accept existing sessions until they expire or are explicitly revoked.
    return Object.keys(users).find(k => users[k].auth === hash(token) && users[k].expiry > Date.now());
  }
  try {
    const [, payload, signature] = token.split(".");
    if (!payload || !/^[a-f0-9]{64}$/.test(signature ?? "")) return;
    const { id, exp } = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (typeof id !== "string" || !Object.hasOwn(users, id) ||
        !Number.isFinite(exp) || exp <= Date.now()) return;
    const expected = sessionSignature(payload, users[id]);
    if (timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex"))) return id;
  } catch {}
}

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
function replacePassword(user, password, temporary, isAdmin = false) {
  check(
    typeof password === "string" &&
      password.trim().length >= (isAdmin ? 15 : 6) &&
      password.length <= 256 &&
      (!isAdmin || new Set(password).size >= 5),
    isAdmin
      ? "Use 15–256 characters with at least five distinct characters."
      : "Use 6–256 characters. Six digits are accepted.",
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
import { getStore } from "@netlify/blobs";
import { recordSession, sessionReport } from "../sessions.mjs";
import { driveStore } from "../drive.mjs";
export default (req, context) => handle(req, driveStore(), context);
export async function handle(req, store, context) {
  let cookie;
  const reply = (data, status = 200) =>
    Response.json(data, {
      status,
      headers: {
        "Cache-Control": "no-store",
        "X-Aerovhyn-Session-Version": "1",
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
    check(raw.length < 4250000, "Request too large", 400);
    const b = JSON.parse(raw),
      a = b.action === "session" ? "load" : b.action;
    check(
      raw.length < 20000 || ["update", "uploadPart"].includes(a),
      "Request too large",
      400,
    );
    if (
      b.action === "session" &&
      !req.headers.get("cookie")?.includes("__Host-av=")
    )
      return reply({ signedOut: true });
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
    for (const key of ["nithin", "venkat", "harshini"]) {
      if (!d.users[key]) {
        const { hash: verifier, ...seed } = initial[key];
        d.users[key] = { ...seed, verifier, pending: true };
        d.rev++;
      }
    }
    const users = d.users,
      token = req.headers
        .get("cookie")
        ?.match(/(?:^|; *)__Host-av=([A-Za-z0-9._-]+)/)?.[1];
    let id = sessionUser(token, users);
    if (b.action === "session" && (!id || users[id].disabled))
      return reply({ signedOut: true });
    const setCookie = (v, age) =>
      (cookie =
        "__Host-av=" +
        v +
        "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=" +
        age);

    let issued;
    const issue = () => {
      const age = users[id].pending ? 900 : 28800;
      issued = sessionToken(id, users[id], age);
      setCookie(issued, age);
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
      if (a === "password")
        replacePassword(u, b.next, false, id === "admin" || u.role === "admin");
      issue();
    }
    check(id && !users[id].disabled, "Please sign in", 401);
    const logs = () => store.sessions ?? getStore({ name: "erp-sessions", consistency: "strong" });
    const track = () => recordSession(logs(), a, id, users[id], token, issued,
      typeof b.tab === "string" && b.tab.length <= 64 ? b.tab : undefined);
    if (a === "heartbeat" || a === "pause") {
      await track();
      return reply({});
    }
    if (a === "sessions") {
      check(!users[id].pending && (id === "admin" || users[id].role === "admin"));
      return reply({ sessions: await sessionReport(logs(), users) });
    }
    if (users[id].pending) {
      if (a === "load")
        return reply({
          pending: true,
          id,
          isAdmin: id === "admin" || users[id].role === "admin",
        });
      check(["login", "logout"].includes(a), "Change your password first.");
    }
    const admin = id === "admin" || users[id].role === "admin",
      now = new Date().toISOString();
    const field = (key, max = 200, optional = false) => {
      let v = String(b[key] ?? "").trim();
      check((optional || v) && v.length <= max, "Check " + key, 400);
      return v;
    };
    const entry = { id: randomUUID(), by: id, time: now };
    d.privateUpdates ??= [];
    const allPosts = () =>
      [...d.updates, ...d.privateUpdates].sort((a, b) =>
        b.time.localeCompare(a.time),
      );
    const visible = (u) => !u.to || u.to === id || u.by === id;

    if (a === "uploadPart") return reply(await stagePart(store, id, b.file));
    if (a === "removePart") {
      await cleanup(store, id, b.ticket);
      return reply({ ok: true });
    }
    if (a === "media") {
      const post = allPosts().find((u) => u.id === b.id && visible(u));
      check(post?.media);
      if (post.media.parts) {
        check(
          Number.isInteger(b.index) &&
            b.index >= 0 &&
            b.index < post.media.parts.length,
          "Invalid segment",
          416,
        );
        return await readMedia(store, post.media.parts[b.index]);
      }
      return await readMedia(store, post.media);
    }
    if (a === "calendar") {
      const u = users[id];
      check(["status", "enable", "disconnect"].includes(b.mode), "Invalid calendar action", 400);
      if ((b.mode === "enable" && !u.calendarToken) || (b.mode === "disconnect" && u.calendarToken)) {
        if (b.mode === "enable") u.calendarToken = randomBytes(32).toString("hex");
        else delete u.calendarToken;
        const saved = await store.setJSON("workspace.json", d, { onlyIfMatch: record.etag });
        check(saved.modified, "Workspace changed. Please retry.", 409);
      }
      return reply({ path: u.calendarToken ? calendarPath(u.calendarToken) : null });
    }
    if (a === "subscribe" || a === "unsubscribe") {
      if (a === "subscribe") {
        check(!b.account || b.account === id);
        check(d.vapid, "Push configuration unavailable. Reload and retry.", 409);
        const sub = normalizeSubscription(b.sub);
        check(!sub.error, sub.error, 400);
        for (const user of Object.values(users)) removeEndpoint(user, b.sub.endpoint);
        users[id].push = [...subscriptions(users[id]), sub].slice(-10);
      } else if (b.endpoint) removeEndpoint(users[id], b.endpoint);
      else delete users[id].push;
      const saved = await store.setJSON("workspace.json", d, {
        onlyIfMatch: record.etag,
      });
      check(saved.modified, "Please retry", 409);
      const tested = a === "subscribe" && b.test === true
        ? await sendAlert(d.vapid, users[id].push.at(-1), "Test alert",
            typeof b.testId === "string" && /^[a-f0-9-]{36}$/.test(b.testId) ? b.testId : undefined)
        : undefined;
      return reply({ ok: true, tested });
    }
    if (a === "pushKey") {
      if (!d.vapid) {
        d.vapid = keys();
        const saved = await store.setJSON("workspace.json", d, {
          onlyIfMatch: record.etag,
        });
        check(saved.modified, "Please retry", 409);
      }
      return reply({ key: d.vapid.publicKey });
    }
    const members = Object.keys(users).filter(
      (k) => k !== "admin" && users[k].role !== "admin",
    );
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
    let label = "",
      createdMedia,
      deletedMedia,
      message,
      topic = "Tasks",
      targets = Object.keys(users).filter(k => k === "admin" || users[k].role === "admin");
    const recipients = () => {
      const t = d.tasks.find((t) => t.id === b.id);
      const p = d.projects.find((p) => p.id === b.id);
      return t
        ? [t.owner]
        : p
          ? members.filter((k) => assignments(k).projects.includes(p))
          : [];
    };
    if (["task", "project", "remove", "stage", "comment"].includes(a))
      targets.push(...recipients());
    if (!["load", "login", "logout", "password"].includes(a)) {
      check(
        (a === "update" && b.file?.tickets && !b.id) || b.rev === d.rev,
        "Workspace changed. Refresh and try again.",
        409,
      );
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
        for (const member of members) {
          delete users[member].calendarToken;
          delete users[member].auth;
          users[member].sessionEpoch = (users[member].sessionEpoch ?? 0) + 1;
        }
      } else if (a === "update") {
        const to = b.to ?? "";
        check(
          typeof to === "string" &&
            (!to ||
              (Object.hasOwn(users, to) && to !== id && !users[to].disabled)),
        );
        const text = field("text", 3000, !!b.file);
        if (b.file)
          createdMedia = b.file.tickets
            ? assemble(d, id, b.file)
            : await saveMedia(store, entry.id, b.file);
        (to || createdMedia ? d.privateUpdates : d.updates).unshift({
          ...entry,
          text,
          to,
          media: createdMedia,
        });
        topic = "Updates";
        message = text || "Sent an attachment";
        targets = to ? [to] : Object.keys(users);
        label = admin ? "Posted an announcement" : "Shared a check-in";
      } else if (a === "remove" && b.kind === "updates") {
        const post = allPosts().find((u) => u.id === b.id);
        check(post && visible(post) && (admin || post.by === id));
        deletedMedia = post.media;
        topic = "Updates";
        targets = post.to ? [post.by, post.to] : Object.keys(users);
        d.privateUpdates = d.privateUpdates.filter((u) => u !== post);
        d.updates = d.updates.filter((u) => u !== post);
        label = "Deleted an update";
      } else if (a === "comment" || a === "stage") {
        check(t && (admin || t.owner === id));
        if (a === "comment") {
          message = field("text", 3000);
          t.comments.push({ ...entry, text: message });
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
              b.user !== "admin" &&
              users[b.user].role !== "admin",
          );
          let u = users[b.user];
          u.name = field("name", 50);
          u.disabled = !!b.disabled;
          if (u.disabled) {
            delete u.auth;
            u.sessionEpoch = (u.sessionEpoch ?? 0) + 1;
          }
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
              users[b.owner].role !== "admin" &&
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
      if (a === "task") targets.push(b.owner);
      if (a === "project" || (a === "remove" && b.kind === "projects")) {
        topic = "Projects";
        targets.push(...recipients(), b.owner);
      }
      if (a === "person") {
        topic = "Account";
        targets.push(b.user);
        if (b.password || b.disabled) {
          delete users[b.user].push;
          delete users[b.user].calendarToken;
        }
      }
      if (label) d.history.unshift({ ...entry, text: label });
      d.history.length = Math.min(300, d.history.length);
      d.rev++;
    }
    if (a === "logout") {
      delete users[id].push;
      delete users[id].auth;
      users[id].sessionEpoch = (users[id].sessionEpoch ?? 0) + 1;
      setCookie("", 0);
    }
    if (a !== "load" && a !== "login") {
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
        if (!b.file?.tickets) await discard(store, createdMedia).catch(() => {});
        cookie = undefined;
        return reply({ error: "Concurrent update. Refresh and retry." }, 409);
      }
    }
    const followUp = [];
    if (label) followUp.push(deliver(d, targets, id, topic, message));
    if (deletedMedia)
      followUp.push(discard(store, deletedMedia).catch(() =>
        console.warn("Media cleanup failed"),
      ));
    if (followUp.length) {
      const work = Promise.allSettled(followUp);
      if (context?.waitUntil) context.waitUntil(work);
      else await work;
    }
    if (["login", "password", "logout"].includes(a)) {
      try { await track(); }
      catch { console.warn("Unable to record session event", a); }
    }
    if (a === "logout") return reply({});
    if (users[id].pending) return reply({pending:true,id,isAdmin:admin});
    return reply({
      rev: d.rev,
      cleanup: deletedMedia?.parts
        ? cleanupTickets(id, deletedMedia)
        : undefined,
      alerts: subscriptions(users[id]).length > 0,
      calendarEnabled: !!users[id].calendarToken,
      alertDevices: subscriptions(users[id]).map(s => hash(s.endpoint)),
      updates: allPosts()
        .filter(visible)
        .map(({ media, ...post }) => ({
          ...post,
          media: media
            ? {
                name: media.name,
                type: media.type,
                size: media.size,
                storage: "Drive",
                multipart: !!media.parts,
              }
            : undefined,
        })),
      projects: admin ? d.projects : assignments(id).projects,
      id,
      isAdmin: admin,
      users: Object.fromEntries(
        Object.entries(users).map(([k, u]) => [
          k,
          { name: u.name, disabled: u.disabled, role: u.role },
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
