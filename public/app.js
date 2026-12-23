const $ = (s) => document.querySelector(s),
  app = $("#app"),
  modal = $("dialog");
const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;");
const stages = ["To do", "In progress", "Blocked", "In review", "Done"];
let d,
  admin,
  page = "Overview",
  query = "",
  status = "",
  owner = "",
  project = "",
  timer;
const btn = (action, title, cls = "", id = "") =>
  `<button type="button" data-action="${action}" data-id="${id}" class="${cls}">${title}</button>`;
const options = (items, value) =>
  items
    .map(
      ([k, v]) =>
        `<option value="${esc(k)}" ${value === k ? "selected" : ""}>${esc(v)}</option>`,
    )
    .join("");
const pairs = (a) => a.map((x) => [x, x]);
const select = (name, title, items, value) =>
  `<label>${title}<select name="${name}">${options(items, value)}</select></label>`;
const input = (name, title, value = "", type = "text", extra = "required") =>
  `<label>${title}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const area = (name, title, value = "") =>
  `<label>${title}<textarea maxlength="3000" name="${name}">${esc(value)}</textarea></label>`;
const brand =
  '<div class="brand"><img src="/aerovhyn.png?v=small" alt="Aerovhyn" width="480" height="300"></div>';
const date = (v) =>
  new Date(v).toLocaleString("en", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
const name = (k) => esc(d.users[k]?.name ?? "Former intern");
const interns = () =>
  Object.entries(d.users)
    .filter(([k, u]) => k !== "admin" && u.role !== "admin")
    .map(([k, u]) => [k, u.name + (u.disabled ? " (inactive)" : "")]);
const projects = () => d.projects.map((p) => [p.id, p.title]);
const late = (t) =>
  t.stage !== "Done" && new Date(t.due + "T23:59:59") < new Date();
function notify(s) {
  const o = $("output");
  o.textContent = s;
  o.hidden = false;
  if (modal.open) modal.append(o);
  clearTimeout(timer);
  timer = setTimeout(() => (o.hidden = true), 4500);
}
modal.onclose = () => {
  if ($("dialog output")) document.body.append($("dialog output"));
};

const tabs = new BroadcastChannel("av-session");
function clearView() {
  uploads.clear();
  uploadPanel.replaceChildren();
  saveQueue.length = 0;
  failedSaves.length = 0;
  queueBase = undefined;
  releasePreviews();
  d = null;
  admin = false;
  page = "Overview";
  deadline = query = status = owner = project = "";
  modal.close();
  if ($("dialog output")) document.body.append($("dialog output"));
  modal.replaceChildren();
  app.replaceChildren();
}
tabs.onmessage = () => {
  clearView();
  location.reload();
};
window.addEventListener("pagehide", clearView);
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
function passwordFields() {
  const isAdmin = d?.isAdmin === true || d?.id === "admin";
  const attrs = `required minlength="${isAdmin ? 15 : 6}" maxlength="256" autocomplete="new-password"`;
  return (
    input(
      "password",
      "Current password",
      "",
      "password",
      'required autocomplete="current-password"',
    ) +
    input("next", "New password", "", "password", attrs) +
    input("confirm", "Confirm new password", "", "password", attrs) +
    `<small>${isAdmin ? "Use 15–256 characters with at least five distinct characters." : "Use at least 6 characters. Six digits are accepted. A longer, unique password is safer."}</small><button class="primary">Save password</button>`
  );
}
function setup() {
  app.innerHTML =
    '<main class="login"><section>' +
    brand +
    '<h1>Secure your account</h1></section><form data-form="password"><h2>Set your private password</h2><p>Please reset your password to continue. Enter the temporary password you just used and choose a new one.</p>' +
    passwordFields() +
    btn("logout", "Sign out", "quiet") +
    "</form></main>";
}
let busy = false, modalVersion = 0;
const saveIndicator = document.createElement("div");
saveIndicator.className = "save-indicator";
saveIndicator.setAttribute("role", "status");
saveIndicator.hidden = true;
document.body.append(saveIndicator);
function saving(message) {
  saveIndicator.textContent = message || "";
  saveIndicator.hidden = !message;
}
async function api(action, b = {}, quiet = false) {
  if (busy) { notify("Please wait for the current save to finish."); return false; }
  const opening = modalVersion;
  try {
    busy = true;
    if (!quiet && action !== "session")
      saving(action === "load" ? "Refreshing…" : action === "login" ? "Signing in…" : "Saving changes…");
    const res = await fetch("/.netlify/functions/api", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, rev: d?.rev, ...b }),
    });
    const data = await res.json();
    if (res.ok && ["logout", "password", "login"].includes(action))
      tabs.postMessage("changed");
    if (action === "login" && !res.ok) {
      const f = $('form[data-form="login"]');
      f.elements.password.value = "";
      f.elements.password.focus();
      $("#loginError").textContent = data.error;
      return false;
    }
    if (
      data.signedOut ||
      res.status === 401 ||
      (action === "logout" && res.ok)
    ) {
      clearView();
      page = "Overview";
      query = status = owner = project = "";
      modal.close();
      login();

      return res.ok;
    }
    if (!res.ok) { notify(data.error || "Save failed"); return false; }
    if (data.cleanup) void removeParts(data.cleanup);
    d = data;
    if (action === "session" || action === "login") presence();
    admin = d.isAdmin || d.id === "admin";
    if (quiet) return true;
    if (modalVersion === opening) modal.close();
    if (d.pending) { setup(); return true; }
    if (["session", "login", "password"].includes(action)) void checkAlerts(d);
    render();
    if (action === "password") notify("Password changed successfully");
    return true;
  } catch {
    notify("Cannot reach workspace. Check your connection and retry.");
    return false;
  } finally {
    busy = false;
    if (!quiet) {
      if (saveQueue.length || failedSaves.length) queueStatus();
      else saving("");
    }
  }
}
function login() {
  app.innerHTML = `<main class="login"><section>${brand}<div><h1>Your workspace.</h1><p>Plan your day. Track projects. Share progress.</p></div></section><form data-form="login"><h1>Welcome back</h1><p>Sign in to your workspace</p>${input("user", "Username", "", "text", 'required autocomplete="username" autocapitalize="none"')}${input("password", "Password", "", "password", 'required autocomplete="current-password"')}<div id="loginError" role="alert"></div><button class="primary">Sign in &nbsp; →</button>${installButton()}</form></main>`;
}
const empty = (s) => '<p class="empty">' + s + "</p>";
const installButton = () =>
  standalone() ? "" : btn("install", "Install app", "quiet install");
const post = (u, remove = false) =>
  `<article><b>${name(u.by)}</b> <small>${date(u.time)}</small>${u.to ? "<small class=direct>Private · to " + name(u.to) + "</small>" : ""}<div class="copy">${esc(u.text)}</div>${u.media ? (/^(image|video)\//.test(u.media.type) ? thumb(u) : btn("media", "↓ " + esc(u.media.name) + " · " + esc(u.media.storage) + " · " + formatBytes(u.media.size), "file", u.id)) : ""}${(admin || u.by === d.id) && remove ? btn("updates", "Delete", "quiet", u.id) : ""}</article>`;
const stage = (t) =>
  `<span class="s${stages.indexOf(t.stage)}">${t.stage}</span>`;
const pname = (t) =>
  esc(d.projects.find((p) => p.id === t.project)?.title || "General");
const row = (t) =>
  btn(
    "detail",
    `<div><b>${esc(t.title)}</b><small>${pname(t)} · ${name(t.owner)}</small></div><em class="${t.priority}">${t.priority}</em>${stage(t)}<small class="${late(t) ? "High" : ""}">${late(t) ? "Overdue · " : ""}${esc(t.due)}</small>`,
    "row",
    t.id,
  );
const sorted = () =>
  [...d.tasks].sort(
    (a, b) =>
      Number(a.stage === "Done") - Number(b.stage === "Done") ||
      a.due.localeCompare(b.due),
  );
function render() {
  observer.disconnect();
  const pages = [
    "Overview",
    "Tasks",
    "Projects",
    "Chats",
    ...(admin ? ["Team", "Activity"] : []),
  ];
  const tasks = d.tasks,
    done = tasks.filter((t) => t.stage === "Done").length;
  let body = "";
  if (page === "Overview") {
    body =
      panorama(tasks, done) +
      `<div class="stats">${[
        ["Open tasks", tasks.length - done],
        ["In review", tasks.filter((t) => t.stage === "In review").length],
        ["Overdue", tasks.filter(late).length],
        ["Completed", done],
      ]
        .map(([s, n], i) =>
          btn(
            "metric",
            s + "<h1>" + n + "</h1>" + ring(n, tasks.length),
            "stat c" + i,
            i,
          ),
        )
        .join("")}</div>
 ${pulse(tasks)}<div class="split"><section><header><h2>Up next</h2>${btn("Tasks", "View all →", "quiet")}</header>${
   sorted()
     .filter((t) => t.stage !== "Done")
     .slice(0, 6)
     .map(row)
     .join("") ||
   empty(admin ? "Create a task to assign work." : "No open assignments.")
 }</section><section><header><h2>Team chats</h2>${btn("Chats", "All →", "quiet")}</header>${
   d.updates
     .slice(0, 3)
     .map((u) => post(u, true))
     .join("") || empty("No announcements or check-ins yet.")
 }</section></div>`;
  }
  if (page === "Tasks")
    body = `<section>${deadline ? btn("Tasks", "Due " + deadline + " ×", "quiet") : ""}<div class="filters"><input placeholder="Search tasks" aria-label="Search tasks" value="${esc(query)}">${select("status", "", [["", "All statuses"], ...pairs([...stages, "Overdue", "Open"])], status)}${admin ? select("owner", "", [["", "Everyone"], ...interns()], owner) : ""}${select("project", "", [["", "All projects"], ...projects()], project)}</div><div id="rows"></div></section>`;
  if (page === "Projects")
    body =
      '<div class="grid">' +
      (d.projects
        .map((p) => {
          const list = tasks.filter((t) => t.project === p.id),
            n = list.filter((t) => t.stage === "Done").length;
          return `<section><h2>${esc(p.title)}</h2><p class="copy">${esc(p.description)}</p><small>${n} of ${list.length} ${admin ? "" : "personal "}tasks complete</small><progress value="${n}" max="${list.length || 1}"></progress>${btn("view", "Tasks →", "", p.id)}${admin ? btn("project", "Edit", "quiet", p.id) + btn("projects", "Delete", "quiet", p.id) : ""}</section>`;
        })
        .join("") || empty("No projects yet.")) +
      "</div>";
  if (page === "Team")
    body =
      '<div class="grid">' +
      interns()
        .map(
          ([k, v]) =>
            `<section><small>${k}</small><h2>${esc(v)}</h2><p>${tasks.filter((t) => t.owner === k && t.stage !== "Done").length} open tasks</p>${btn("person", "Manage account", "", k)}</section>`,
        )
        .join("") +
      "</div>";
  if (page === "Chats" || page === "Activity")
    body =
      "<section>" +
      ((page === "Chats" ? d.updates : d.history)
        .map((u) => post(u, page === "Chats"))
        .join("") ||
        empty(page === "Chats" ? "No chats yet." : "No activity yet.")) +
      "</section>";
  if (admin && page === "Activity") {
    body = '<section><h2>Session logs</h2><p>Latest 300 sessions · Local times · Estimated visible time (hh:mm:ss)</p><div id="sessionLog">Loading sessions…</div></section><h2>Workspace activity</h2>' + body;
    queueMicrotask(showSessions);
  }
  const add =
    page === "Chats"
      ? btn("update", "+ New chat message", "primary")
      : admin && page === "Projects"
        ? btn("project", "+ New project", "primary")
        : admin && ["Overview", "Tasks"].includes(page)
          ? btn("task", "+ New task", "primary")
          : "";
  app.innerHTML = `<aside>${brand}<small>${admin ? "ADMIN" : "INTERN"} WORKSPACE</small><nav>${pages.map((p, i) => btn(p === "Chats" ? "Chats" : p, ["◫", "☑", "◇", "✧", "◎", "◷"][i] + "　" + p, page === p ? "active" : "")).join("")}</nav><footer>${name(d.id)}${btn("logout", "Sign out")}</footer></aside><main><header><div><small>${new Date().toLocaleDateString("en", { weekday: "long", month: "long", day: "numeric" })}</small><h1>${page}</h1></div><div>${installButton()}${btn("alerts", deviceAlerts ? "Alerts on" : "Enable alerts", "quiet")}${btn("testAlert", "Test alert", "quiet")}${btn("calendar", d.calendarEnabled ? "Manage Google Calendar" : "Connect Google Calendar", "quiet")}${btn("password", "Password", "quiet")}${btn("load", "Refresh", "quiet")}${add}</div></header>${releaseNotice()}${body}</main>`;
  if (page === "Tasks") filter();
  document.querySelectorAll(".preview").forEach((el) => observer.observe(el));
}
function filter() {
  $("#rows").innerHTML =
    sorted()
      .filter(
        (t) =>
          (!deadline || t.due === deadline) &&
          (!owner || t.owner === owner) &&
          (!project || t.project === project) &&
          (!status ||
            status === t.stage ||
            (status === "Overdue" && late(t)) ||
            (status === "Open" && t.stage !== "Done")) &&
          (t.title + " " + t.description)
            .toLowerCase()
            .includes(query.toLowerCase()),
      )
      .map(row)
      .join("") || empty("No matching tasks.");
}
document.oninput = (e) => {
  if (e.target.closest(".filters")) {
    const el = e.target;
    if (!el.name) query = el.value;
    if (el.name === "status") status = el.value;
    if (el.name === "owner") owner = el.value;
    if (el.name === "project") project = el.value;
    filter();
  }
};
const form = (a, id, fields, label = "Save") =>
  `<form data-form="${a}" data-id="${id}">${fields}<button class="primary">${label}</button></form>`;
function show(title, body) {
  modalVersion++;
  if ($("dialog output")) document.body.append($("dialog output"));
  modal.innerHTML =
    "<header><h2>" +
    title +
    "</h2>" +
    btn("close", "✕", "quiet") +
    "</header>" +
    body;
  modal.showModal();
}
// Keep edits responsive while serializing durable Drive commits.
const saveQueue = [], failedSaves = [];
let queueBase, draining = false;
window.addEventListener("beforeunload", event => {
  if (uploads.size || saveQueue.length || failedSaves.length) {
    event.preventDefault();
    event.returnValue = "";
  }
});
function queueStatus() {
  if (saveQueue.length) saving("Saving " + saveQueue.length + " change(s)…");
  else if (failedSaves.length) {
    saveIndicator.hidden = false;
    saveIndicator.replaceChildren();
    const button = document.createElement("button");
    button.textContent = "Review failed save (" + failedSaves.length + ")";
    button.onclick = reviewFailed;
    saveIndicator.append(button);
  } else saving("");
}
function reviewFailed() {
  const item = failedSaves.shift();
  if (!item) return;
  queueStatus();
  if (item.html) {
    modalVersion++;
    modal.innerHTML = item.html;
    const f = modal.querySelector("form");
    for (const [key, value] of Object.entries(item.values)) {
      const el = f?.elements.namedItem(key);
      if (el && el.type !== "file") el.value = value;
    }
    if (!modal.open) modal.showModal();
  } else if (confirm("Retry this failed change?")) {
    optimistic(item.action, item.payload, item.apply);
  }
}
async function drainSaves() {
  if (draining) return;
  draining = true;
  try {
    while (saveQueue.length && d?.id === queueBase?.id) {
      const item = saveQueue[0];
      const ok = await api(item.action, item.payload, true);
      if (!d?.tasks || d.id !== queueBase?.id) break;
      if (ok) queueBase = structuredClone(d);
      else {
        failedSaves.push(item);
        // Refresh the authoritative revision before sending the next edit.
        const refreshed = await api("load", {}, true);
        if (!d?.tasks || d.id !== queueBase?.id) break;
        if (refreshed) queueBase = structuredClone(d);
      }
      saveQueue.shift();
      d = structuredClone(queueBase);
      for (const pending of saveQueue) pending.apply(d);
      if (!saveQueue.length) render();
      queueStatus();
    }
  } finally {
    draining = false;
    if (!d?.tasks) { saveQueue.length = 0; failedSaves.length = 0; }
    queueBase = undefined;
    queueStatus();
  }
}
function optimistic(action, payload, apply) {
  if ((!draining && busy) || !d?.tasks) { notify("Please wait for the current request."); return; }
  if (!saveQueue.length) queueBase = structuredClone(d);
  const html = action !== "remove" && modal.open ? modal.innerHTML : "";
  const values = modal.open && modal.querySelector("form")
    ? Object.fromEntries(new FormData(modal.querySelector("form"))) : {};
  saveQueue.push({ action, payload, apply, html, values });
  apply(d);
  modal.close();
  render();
  queueStatus();
  void drainSaves();
}
const localEntry = () => ({ id: "local-" + crypto.randomUUID(), by: d.id, time: new Date().toISOString() });
document.onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  if (
    f.dataset.form === "password" &&
    f.elements.next.value !== f.elements.confirm.value
  )
    return notify("New passwords do not match");
  if (f.dataset.form === "update") {
    const file = f.elements.attachment.files[0];
    if (file?.size > 2 * 1024 ** 3) return notify("Choose a file up to 2 GB");
    if (!file && !f.elements.text.value.trim())
      return notify("Add a message or attachment");
    const payload = { text: f.elements.text.value, to: f.elements.to.value };
    if (!file) {
      const entry = { ...localEntry(), text: payload.text, to: payload.to };
      return optimistic("update", payload, state => {
        state.updates.unshift(entry);
      });
    }
    if (!file.size) return notify("Choose a non-empty file.");
    modal.close();
    f.remove();
    enqueueUpload(file, payload);
    return;
  }
  const action = f.dataset.form;
  const payload = { id: f.dataset.id, ...Object.fromEntries(new FormData(f)) };
  if ([payload.id, payload.project].some(value => value?.startsWith("local-")))
    return notify("Wait for the related change to finish saving.");
  if (["stage", "comment"].includes(action) && d?.tasks) {
    const task = d.tasks.find(t => t.id === payload.id);
    const comment = { ...localEntry(), text: payload.text };
    if (task) return optimistic(action, payload, state => {
      const current = state.tasks.find(t => t.id === payload.id);
      if (!current) return;
      if (action === "stage") current.stage = payload.stage;
      else current.comments.push(comment);
    });
  }
  if (["task", "project"].includes(action) && d?.tasks) {
    const entry = localEntry();
    return optimistic(action, payload, state => {
      const list = action === "task" ? state.tasks : state.projects;
      const { id, ...fields } = payload;
      const existing = list.find(item => item.id === id);
      if (existing) Object.assign(existing, fields);
      else list.unshift({
        ...entry, ...fields,
        ...(action === "task" ? { stage: "To do", comments: [] } : {}),
      });
    });
  }
  api(action, payload);
};
document.onclick = async (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const { action: a, id } = el.dataset;
  if (id?.startsWith("local-")) return notify("This change is still saving.");
  if (a === "Chats") {
    page = "Chats";
    query = status = owner = project = deadline = "";
    render();
    return;
  }
  if (a === "install") return installApp();
  if (a === "logout" && uploads.size && !confirm("Sign out and stop pending uploads?")) return;
  if (a === "logout") return api(a);
  if (!d?.tasks) return;
  const t = d.tasks.find((x) => x.id === id) || {},
    p = d.projects.find((x) => x.id === id) || {};
  switch (a) {
    case "calendar":
      return calendarDialog(d.calendarEnabled ? "status" : "enable");
    case "enableCalendar":
      return calendarDialog("enable");
    case "disconnectCalendar":
      return calendarDialog("disconnect");
    case "copyCalendar": {
      const link = $("#calendarLink");
      link.select();
      try { await navigator.clipboard.writeText(link.value); el.textContent = "Copied"; }
      catch { notify("Copy the selected link manually."); }
      return;
    }
    case "password":
      return show(
        "Change password",
        '<form data-form="password">' + passwordFields() + "</form>",
      );
    case "close":
      return modal.close();
    case "load":
      return api(a);
    case "tasks":
    case "projects":
    case "updates":
      if (confirm("Permanently delete this item?"))
        optimistic("remove", { kind: a, id }, state => {
          state[a] = state[a].filter(item => item.id !== id);
        });
      return;
    case "detail":
      return show(
        esc(t.title),
        `<p>${pname(t)} · ${name(t.owner)} · ${t.priority} priority · Due ${t.due}</p><div class="copy">${esc(t.description)}</div>${admin ? btn("task", "Edit", "", id) + btn("tasks", "Delete", "quiet", id) : ""}${admin || t.stage !== "Done" ? form("stage", id, select("stage", "Status", pairs(admin ? stages : stages.slice(0, -1)), t.stage), "Update status") : stage(t)}<h2>Discussion</h2>${t.comments.map((u) => post(u)).join("")}${form("comment", id, area("text", "Feedback, notes or delivery link"), "Post comment")}`,
      );
    case "person":
      return show(
        "Manage " + id,
        form(
          a,
          "",
          '<input type="hidden" name="user" value="' +
            id +
            '">' +
            input("name", "Display name", d.users[id].name) +
            input(
              "password",
              "Temporary password (optional)",
              "",
              "password",
              'minlength="6" autocomplete="new-password"',
            ) +
            '<label><input type="checkbox" name="disabled" ' +
            (d.users[id].disabled ? "checked" : "") +
            "> Disable access</label>",
        ),
      );
    case "preview":
      return viewMedia(el, id);
    case "media":
      return downloadMedia(id);
    case "dismissRelease":
      try { localStorage.setItem("release-alerts-v1-" + d.id, "seen"); } catch {}
      el.closest(".releaseNotice").remove();
      return;
    case "repairAlerts":
      return enableAlerts(true, true, true);
    case "testAlert":
      return enableAlerts(true, true);
    case "alerts":
      return enableAlerts();
    case "update":
      return show(
        "New chat message",
        form(
          a,
          "",
          select("to", "Share with", [
            ["", "Everyone"],
            ...Object.entries(d.users)
              .filter(([k, u]) => k !== d.id && !u.disabled)
              .map(([k, u]) => [k, u.name]),
          ]) +
            area("text", "Message") +
            '<label>Attach media<input type="file" name="attachment" accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,audio/mpeg,audio/mp4,audio/ogg,audio/webm,application/pdf"></label><small>One image, video, audio file or PDF up to 2 GB. You can keep working after sending. Leave the app open until uploads finish. Choose a person for a private update.</small>',
          "Send",
        ),
      );
    case "task":
    case "project": {
      const item = a === "task" ? t : p;
      return show(
        (id ? "Edit " : "New ") + a,
        form(
          a,
          id,
          input("title", "Title", item.title) +
            area("description", "Description", item.description) +
            (a === "task"
              ? select("owner", "Assign to", interns(), t.owner) +
                select(
                  "project",
                  "Project",
                  [["", "General"], ...projects()],
                  t.project || project,
                ) +
                select(
                  "priority",
                  "Priority",
                  pairs(["Normal", "High", "Low"]),
                  t.priority,
                ) +
                input("due", "Due date", t.due, "date")
              : select(
                  "owner",
                  "Project lead (task assignees also get access)",
                  [["", "Task assignees only"], ...interns()],
                  p.owner,
                )),
        ),
      );
    }
    default:
      deadline = query = owner = status = project = "";
      page = a;
      if (a === "member") {
        owner = id;
        page = "Tasks";
      }
      if (a === "due") {
        page = "Tasks";
        deadline = id;
      }
      if (a === "view") {
        page = "Tasks";
        project = id;
      }
      if (a === "metric") {
        page = "Tasks";
        status = ["Open", "In review", "Overdue", "Done"][id];
      }
      render();
  }
};
let deadline = "";
const standalone = () =>
  matchMedia("(display-mode: standalone)").matches || navigator.standalone;
let installEvent;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installEvent = e;
});
window.addEventListener("appinstalled", () => {
  document.querySelectorAll(".install").forEach((el) => el.remove());
  notify("Installed. Sign in and enable alerts.");
});
async function installApp() {
  if (installEvent) {
    const prompt = installEvent;
    installEvent = null;
    await prompt.prompt();
    return;
  }
  show(
    "Install Aerovhyn",
    "<p>In Chrome on Android, open the ⋮ menu, choose Add to Home screen, then Install. On iPhone, use Share → Add to Home Screen.</p><p>Open the app, sign in and choose Enable alerts.</p>",
  );
}
async function requestData(action, fields = {}) {
  const r = await fetch("/.netlify/functions/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...fields }),
  });
  if (!r.ok) {
    const info = await r.json().catch(() => ({}));
    throw Object.assign(Error(info.error || "Request failed"), {
      status: r.status,
    });
  }
  return action === "media" ? r.blob() : r.json();
}
async function downloadMedia(id) {
  try {
    const media = d.updates.find((u) => u.id === id).media;
    const link = document.createElement("a");
    link.href = media.multipart
      ? await streamURL(id, media)
      : URL.createObjectURL(await requestData("media", { id }));
    link.download =
      media.name.replace(/[^a-z0-9_-]/gi, "_") +
      "." +
      ({ "image/jpeg": "jpg", "audio/mpeg": "mp3", "audio/mp4": "m4a" }[
        media.type
      ] || media.type.split("/")[1]);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  } catch (e) {
    notify(e.message);
  }
}
let deviceAlerts = false;
let changingAlerts = false;

function markAlertsEnabled(account) {
  deviceAlerts = true;
  const button = $('[data-action="alerts"]');
  if (button) {
    button.textContent = "Alerts on";
  }
  try { localStorage.setItem("alertOwner", account); } catch {}
}

async function checkAlerts(account) {
  deviceAlerts = false;
  if (window.Notification?.permission !== "granted" || !navigator.serviceWorker) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager?.getSubscription();
    const digest = sub && await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sub.endpoint));
    const fingerprint = digest && Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    if (account !== d || changingAlerts) return;
    if (fingerprint && account.alertDevices?.includes(fingerprint)) {
      markAlertsEnabled(account.id);
    } else if (localStorage.getItem("alertOwner") === account.id) {
      await enableAlerts(false);
    }
  } catch {
    // The manual enable button remains available if the browser blocks storage.
  }
}

function alertStatus(id, message) {
  const status = $("#alertStatus");
  if (id && status?.dataset.test === id) status.textContent = message;
}

async function enableAlerts(test = true, testing = false, repair = false) {
  if (changingAlerts) return;
  changingAlerts = true;
  const account = d.id;
  const testId = test && (testing || !deviceAlerts) ? crypto.randomUUID() : null;
  const status = message => testId ? alertStatus(testId, message) : notify(message);
  if (testId) {
    if (modal.open) modal.close();
    show("Notification test", `<p id="alertStatus" role="status" data-test="${testId}">Checking permission and registering this device…</p>
      <p>On Android, allow notifications for Chrome and the installed Aerovhyn app in Settings. Check this site's permission in Chrome too.</p>
      ${btn("repairAlerts", "Reset this device and retry", "quiet")}`);
  }
  try {
    if (!window.PushManager || !window.Notification || !navigator.serviceWorker)
      return status("Push alerts require a supported browser and HTTPS.");
    if (Notification.permission !== "granted" && await Notification.requestPermission() !== "granted")
      return status("Notifications are blocked or permission was dismissed. Allow notifications, then retry.");
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) => setTimeout(() => reject(Error("Notification service unavailable. Reload and retry.")), 15000)),
    ]);
    const manager = reg.pushManager;
    let sub = await manager.getSubscription();
    if (account !== d?.id) return;
    if (!testId && test && sub) {
      if (!confirm("Turn off alerts on this device?")) return;
      await requestData("unsubscribe", { endpoint: sub.endpoint });
      deviceAlerts = false;
      localStorage.removeItem("alertOwner");
      await sub.unsubscribe();
      render();
      return;
    }
    const { key } = await requestData("pushKey");
    const bytes = Uint8Array.from(
      atob(key.replaceAll("-", "+").replaceAll("_", "/") + "="),
      c => c.charCodeAt(0),
    );
    const current = new Uint8Array(sub?.options.applicationServerKey ?? []);
    if (sub && (repair || current.length !== bytes.length || current.some((b, i) => b !== bytes[i]))) {
      await requestData("unsubscribe", { endpoint: sub.endpoint });
      await sub.unsubscribe();
      deviceAlerts = false;
      sub = null;
    }
    sub ??= await manager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
    if (account !== d?.id) return;
    const keys = {};
    for (const name of ["p256dh", "auth"]) {
      const raw = sub.getKey(name);
      if (!raw) throw Error("Missing " + name + " key. Reset this device and retry.");
      keys[name] = btoa(String.fromCharCode(...new Uint8Array(raw)))
        .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    }
    const result = await requestData("subscribe", {
      sub: { endpoint: sub.endpoint, keys }, test, account, testId,
    });
    if (account !== d?.id) return;
    markAlertsEnabled(account);
    if (test && !result.tested) {
      status("The push service rejected the test or timed out. Reset this device and retry.");
    } else if (test && $("#alertStatus")?.dataset.received !== testId) {
      status("Push service accepted the test. Waiting for this device…");
      setTimeout(() => {
        if ($("#alertStatus")?.dataset.received !== testId)
          status("No receipt from this device yet. Reset this device and retry.");
      }, 20000);
    }
  } catch (e) {
    status(e.name + ": " + e.message);
  } finally {
    changingAlerts = false;
  }
}
function openTopic(topic) {
  if (
    ["Tasks", "Chats", "Projects"].includes(
      topic === "Updates" ? "Chats" : topic,
    )
  ) {
    page = topic === "Updates" ? "Chats" : topic;
    query = status = owner = project = deadline = "";
  }
}
openTopic(new URLSearchParams(location.search).get("open"));
if (navigator.serviceWorker) {
  navigator.serviceWorker
    .register("/sw.js", { updateViaCache: "none" })
    .catch(() => notify("Installation unavailable. Reload to retry."));
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data?.type === "alertReceipt") {
      const target = $("#alertStatus");
      if (target && target.dataset.test === e.data.testId) {
        target.dataset.received = e.data.testId;
        alertStatus(e.data.testId, e.data.shown
          ? "Push received. Chrome accepted the display request. If no alert appeared, check system notification settings."
          : "Push received, but Chrome could not display it. Check notification permissions.");
      }
      return;
    }
    if (d?.tasks && !modal.open) {
      openTopic(e.data);
      api("load");
    } else notify("New activity. Refresh after saving.");
  });
}
api("session");
function ring(n, total) {
  const pct = total ? (100 * n) / total : 0;
  return `<svg class="ring" viewBox="0 0 50 50" aria-hidden="true"><circle cx="25" cy="25" r="20" opacity=".13"/><circle cx="25" cy="25" r="20" pathLength="100" stroke-dasharray="${pct} 100"/></svg>`;
}
function panorama(tasks, done) {
  return `<section class="scene"><div><small>${admin ? "TEAM" : "PERSONAL"} PROGRESS</small><h2>${tasks.length ? Math.round((100 * done) / tasks.length) + "% complete" : admin ? "Ready for your first project?" : "Welcome, " + esc(d.id[0].toUpperCase() + d.id.slice(1))}</h2><p>${done} of ${tasks.length} tasks completed · ${d.projects.length} projects</p>${admin ? btn("project", "+ New project") : btn("update", "+ Daily check-in")}</div></section>`;
}
function pulse(tasks) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const day = new Date();
    day.setDate(day.getDate() + i);
    const key = [
      day.getFullYear(),
      String(day.getMonth() + 1).padStart(2, "0"),
      String(day.getDate()).padStart(2, "0"),
    ].join("-");
    return btn(
      "due",
      "<small>" +
        day.toLocaleDateString("en", { weekday: "short" }) +
        "</small><b>" +
        day.getDate() +
        "</b><em>" +
        tasks.filter((t) => t.due === key).length +
        "</em>",
      i ? "day" : "day today",
      key,
    );
  }).join("");
  const people = interns()
    .map(([k, v]) => {
      const list = tasks.filter((t) => t.owner === k);
      return btn(
        "member",
        "<b>" +
          esc(k) +
          '</b><progress max="' +
          Math.max(1, list.length) +
          '" value="' +
          list.filter((t) => t.stage === "Done").length +
          '"></progress><small>' +
          list.filter((t) => t.stage === "Done").length +
          " / " +
          list.length +
          "</small>",
        "person",
        k,
      );
    })
    .join("");
  return (
    '<div class="pulse"><section><header><h2>Deadlines</h2><small>Next 7 days · task count</small></header><div class="days">' +
    days +
    "</div></section>" +
    (admin
      ? "<section><header><h2>Team progress</h2><small>Done / total</small></header>" +
        people +
        "</section>"
      : "") +
    "</div>"
  );
}
const mediaURLs = new Set();
const viewer = document.createElement("dialog");
viewer.className = "viewer";
document.body.append(viewer);
viewer.onclose = () => viewer.replaceChildren();
function releasePreviews() {
  previewGeneration++;
  previewCache.clear();
  observer.disconnect();
  viewer.close();
  for (const url of mediaURLs) URL.revokeObjectURL(url);
  mediaURLs.clear();
}
const previewCache = new Map();
let previewGeneration = 0, previewTail = Promise.resolve();
async function previewURL(id, media) {
  if (media.multipart) return streamURL(id, media);
  if (previewCache.has(id)) return previewCache.get(id);
  const generation = previewGeneration;
  // Avoid starting a burst of Drive requests when opening a busy chat.
  const request = previewTail.catch(() => {}).then(() => {
    if (generation !== previewGeneration) throw Error("Session ended");
    return requestData("media", { id });
  }).then(blob => {
    if (generation !== previewGeneration) throw Error("Session ended");
    const url = URL.createObjectURL(blob);
    mediaURLs.add(url);
    return url;
  }).catch(error => {
    if (previewCache.get(id) === request) previewCache.delete(id);
    throw error;
  });
  previewTail = request;
  previewCache.set(id, request);
  // Bound memory use while keeping previews stable across navigation and saves.
  if (previewCache.size > 32) {
    const oldest = previewCache.keys().next().value;
    const previous = previewCache.get(oldest);
    previewCache.delete(oldest);
    previous.then(url => { URL.revokeObjectURL(url); mediaURLs.delete(url); }).catch(() => {});
  }
  return request;
}
function thumb(u) {
  if (page === "Overview") return btn("preview", "View attachment", "file", u.id);
  return btn("preview", "Loading preview…", "preview", u.id);
}
const observer = new IntersectionObserver(
  (entries) => {
    for (const entry of entries)
      if (entry.isIntersecting) {
        observer.unobserve(entry.target);
        loadPreview(entry.target);
      }
  },
  { rootMargin: "0px" },
);
const previewLoads = new WeakMap();
function loadPreview(button) {
  if (!previewLoads.has(button)) {
    const work = fetchPreview(button).finally(() => previewLoads.delete(button));
    previewLoads.set(button, work);
  }
  return previewLoads.get(button);
}
async function fetchPreview(button) {
  if (button.dataset.busy) return;
  button.dataset.busy = "1";
  const id = button.dataset.id;
  try {
    const media = d.updates.find((u) => u.id === id).media;
    const video = media.type.startsWith("video/");
    const url = await previewURL(id, media);
    if (!button.isConnected) return;
    const item = document.createElement(video ? "video" : "img");
    button.className = "preview";
    const label = d.updates.find((u) => u.id === id).media.name;
    button.setAttribute("aria-label", "Open " + label);
    if (video) {
      item.muted = true;
      item.playsInline = true;
      item.preload = "metadata";
    } else item.alt = label;
    item.src = url + (video ? "#t=0.1" : "");
    button.replaceChildren(item);
    const icon = document.createElement("span");
    icon.textContent = video ? "▶ Play" : "⛶ View";
    button.append(icon);
    button.dataset.url = url;
  } catch {
    button.textContent = "Preview unavailable · Retry";
  } finally {
    delete button.dataset.busy;
  }
}
async function viewMedia(button, id) {
  if (!button.dataset.url) await loadPreview(button);
  if (!button.dataset.url || !button.isConnected) return;
  const video = d.updates.find(u => u.id === id)?.media?.type.startsWith("video/");
  const item = document.createElement(video ? "video" : "img");
  if (video) {
    item.controls = true;
    item.playsInline = true;
    item.autoplay = true;
  } else item.alt = d.updates.find((u) => u.id === id).media.name;
  item.src = button.dataset.url;
  const close = document.createElement("button");
  close.textContent = "✕ Close";
  close.onclick = () => viewer.close();
  viewer.replaceChildren(item, close);
  viewer.showModal();
  viewer.onclick = (e) => {
    if (e.target === viewer) viewer.close();
  };
}
const PART = 3 * 1024 ** 2;
const transfers = new WeakMap();
function formatBytes(n) {
  return n >= 1024 ** 3
    ? (n / 1024 ** 3).toFixed(2) + " GB"
    : n >= 1024 ** 2
      ? (n / 1024 ** 2).toFixed(1) + " MB"
      : Math.ceil(n / 1024) + " KB";
}
async function uploadParts(file, send, isCurrent) {
  let job = transfers.get(file);
  if (!job) {
    job = {
      upload: crypto.randomUUID(),
      type: file.type,
      name: file.name,
      size: file.size,
      tickets: [],
    };
    transfers.set(file, job);
  }
  const count = Math.ceil(file.size / PART);
  let cursor = 0,
    completed = job.tickets.filter(Boolean).length,
    error;
  const active = () => isCurrent() && !error;
  const progress = () =>
    (send.textContent =
      "Uploading " +
      Math.floor((completed / count) * 100) +
      "% · " +
      formatBytes(file.size));
  progress();
  async function worker() {
    while (active() && cursor < count) {
      const index = cursor++;
      if (job.tickets[index]) continue;
      try {
        const data = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(r.result.split(",")[1]);
          r.onerror = reject;
          r.readAsDataURL(file.slice(index * PART, (index + 1) * PART));
        });
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            if (!active()) return;
            const result = await requestData("uploadPart", {
              file: {
                upload: job.upload,
                size: file.size,
                type: file.type,
                index,
                data,
              },
            });
            job.tickets[index] = result.ticket;
            completed++;
            progress();
            break;
          } catch (e) {
            if (attempt === 2 || e.status < 500) throw e;
            await new Promise((resolve) =>
              setTimeout(resolve, 1500 * (attempt + 1)),
            );
          }
        }
      } catch (e) {
        error = e;
      }
    }
  }
  await Promise.all(Array.from({ length: 3 }, worker));
  if (error) throw error;
  if (!active() || completed !== count) throw Error("Upload stopped");
  send.textContent = "Publishing…";
  return job;
}
async function removeParts(tickets) {
  let failed = 0;
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (tickets.length) {
        try {
          await requestData("removePart", { ticket: tickets.pop() });
        } catch {
          failed++;
        }
      }
    }),
  );
  if (failed) notify("Post removed. Some encrypted parts remain in Drive.");
}
async function streamURL(id, media) {
  if (!navigator.serviceWorker?.controller)
    throw Error("Refresh the app to enable large files");
  return "/av-media/" + id + "/" + media.size;
}
const sessionTab = crypto.randomUUID();
async function sessionRequest(action) {
  const response = await fetch("/.netlify/functions/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, tab: sessionTab }),
    keepalive: action === "pause",
  });
  if (!response.ok) throw Error("Session request failed");
  return response.json();
}

function presence() {
  if (!d) return;
  const hidden = document.hidden;
  void sessionRequest(hidden ? "pause" : "heartbeat").catch(() => {});
  if (!hidden && admin && page === "Activity") void showSessions();
}
document.addEventListener("visibilitychange", presence);
setInterval(() => { if (!document.hidden) presence(); }, 60000);

async function showSessions() {
  const target = $("#sessionLog");
  if (!target || !admin) return;
  try {
    const { sessions } = await sessionRequest("sessions");
    if (!target.isConnected) return;
    const stamp = time => time ? esc(new Date(time).toLocaleString()) : "—";
    const duration = ms => [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60,
      Math.floor(ms / 1000) % 60].map(n => String(n).padStart(2, "0")).join(":");
    target.innerHTML = sessions.length ? `<table>
      <thead><tr><th>User</th><th>Status</th><th>Login</th><th>Logout</th>
      <th>Last seen</th><th>Online time</th></tr></thead>
      <tbody>${sessions.map(r => `<tr><td>${name(r.id)} (${esc(r.id)})</td>
        <td>${esc(r.status)}</td><td>${stamp(r.login)}</td><td>${stamp(r.logout)}</td>
        <td>${stamp(r.seen)}</td><td>${duration(r.duration)}</td></tr>`).join("")}</tbody>
      </table>` : "No sessions yet.";
  } catch {
    target.textContent = "Session logs unavailable. Refresh to retry.";
  }
}

// Installed Chrome windows may stay open across multiple deployments.
const runningScript = document.currentScript.src;
let checkingRelease = false;
async function checkRelease() {
  if (document.hidden || checkingRelease || $("#applyUpdate")) return;
  checkingRelease = true;
  try {
    const response = await fetch("/", { cache: "no-store" });
    if (!response.ok) return;
    const next = (await response.text()).match(/<script src="(\/app\.js\?v=[\w.-]+)"/)?.[1];
    if (!next || new URL(next, location.origin).href === runningScript) return;
    const update = document.createElement("button");
    update.id = "applyUpdate";
    update.className = "primary";
    update.textContent = "Update available · Reload";
    update.onclick = () => {
      if (uploads.size || busy || draining || changingAlerts || modal.open || saveQueue.length || failedSaves.length)
        return notify("Finish saving your work before updating.");
      location.reload();
    };
    document.body.append(update);
  } catch {
    // Retry when the app reconnects.
  } finally {
    checkingRelease = false;
  }
}
document.addEventListener("visibilitychange", checkRelease);
window.addEventListener("online", checkRelease);
setInterval(checkRelease, 300000);

function releaseNotice() {
  try {
    if (localStorage.getItem("release-alerts-v1-" + d.id)) return "";
  } catch {}
  return `<section class="releaseNotice" role="status"><div><strong>Workspace updated</strong>
    <p>Notifications now work across devices. Choose Enable alerts on each device, then Test alert to check delivery.</p></div>
    ${btn("dismissRelease", "Dismiss", "quiet")}</section>`;
}

function googleSubscription(path) {
  const url = new URL("https://calendar.google.com/calendar/render");
  url.searchParams.set("cid", location.origin + path);
  return url.href;
}

async function calendarDialog(mode) {
  if (mode === "disconnect" && !confirm("Revoke this link for all calendar subscribers? Remove the calendar in Google Calendar too.")) return;
  // Open during the click so Chrome does not block navigation after the API call.
  const tab = mode === "enable" ? window.open("about:blank", "_blank") : null;
  if (tab) {
    tab.opener = null;
    tab.document.title = "Google Calendar";
    tab.document.body.textContent = "Preparing your Aerovhyn calendar…";
  }
  show("Google Calendar", "<p>Checking your calendar…</p>");
  const opening = modalVersion;
  try {
    const { path } = await requestData("calendar", { mode });
    if (!modal.open || opening !== modalVersion || !d) {
      tab?.close();
      return;
    }
    d.calendarEnabled = !!path;
    const button = $('[data-action="calendar"]');
    if (button) button.textContent = path ? "Manage Google Calendar" : "Connect Google Calendar";
    if (!path) {
      tab?.close();
      show("Google Calendar", (mode === "disconnect" ? "<p>Access revoked. Remove the old subscription in Google Calendar.</p>" : "") +
        btn("enableCalendar", "Connect Google Calendar", "primary"));
      return;
    }
    const target = googleSubscription(path);
    const summary = admin ? "Open team tasks and assignee names" : "Your open tasks";
    show("Google Calendar", `<p>Confirm <strong>Add calendar</strong> in Google. If the prompt doesn’t appear, open it on a computer with the same Google account.</p>
      <p><a href="${esc(target)}" target="_blank" rel="noopener noreferrer">Open Google Calendar setup</a></p>
      <p>${summary} appear on their due dates. Google refreshes periodically. Edit tasks in the ERP.</p>
      <details><summary>Manual setup</summary>
        <p>Keep this link private. Anyone with it can read these deadlines.</p>
        <label>Private calendar URL<input id="calendarLink" readonly value="${esc(location.origin + path)}"></label>
        ${btn("copyCalendar", "Copy link", "quiet")}
        <p>On a computer, use Other calendars → From URL in Google Calendar.</p>
      </details>
      ${btn("disconnectCalendar", "Revoke link", "quiet")}`);
    if (tab && !tab.closed) tab.location.replace(target);
  } catch (error) {
    tab?.close();
    if (modal.open && opening === modalVersion) show("Google Calendar", esc(error.message));
  }
}

const uploads = new Set();
const uploadPanel = document.createElement("div");
uploadPanel.className = "uploads";
uploadPanel.setAttribute("aria-live", "polite");
document.body.append(uploadPanel);
let uploading = false;

function enqueueUpload(file, payload) {
  const row = document.createElement("div");
  const name = document.createElement("strong");
  name.textContent = file.name;
  const status = document.createElement("span");
  status.textContent = "Queued";
  row.append(name, status);
  uploadPanel.append(row);
  uploads.add({ file, payload, row, status, owner: d.id });
  void drainUploads();
}

async function drainUploads() {
  if (uploading) return;
  uploading = true;
  try {
    for (const item of uploads) {
      if (item.failed) continue;
      const { file, payload, status, row, owner } = item;
      const current = () => uploads.has(item) && d?.id === owner;
      try {
        const attachment = await uploadParts(file, status, current);
        // Stage files independently, then serialize only the final workspace write.
        while (current() && (busy || draining || saveQueue.length))
          await new Promise(resolve => setTimeout(resolve, 150));
        if (!current()) continue;
        const ok = await api("update", { ...payload, file: attachment }, true);
        if (!current()) continue;
        if (!ok) throw Error("Could not publish. Check chat before retrying.");
        uploads.delete(item);
        row.remove();
        if (page === "Chats" || page === "Overview") render();
        notify("Sent " + file.name);
      } catch (error) {
        if (!current()) continue;
        item.failed = true;
        status.textContent = error.message || "Upload interrupted";
        const retry = document.createElement("button");
        retry.textContent = "Retry";
        const dismiss = document.createElement("button");
        dismiss.textContent = "Dismiss";
        retry.onclick = () => {
          retry.remove();
          dismiss.remove();
          status.textContent = "Queued";
          item.failed = false;
          uploads.delete(item);
          uploads.add(item);
          void drainUploads();
        };
        dismiss.onclick = () => {
          uploads.delete(item);
          row.remove();
        };
        row.append(retry, dismiss);
      }
    }
  } finally {
    uploading = false;
  }
}
