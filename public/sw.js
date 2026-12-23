self.addEventListener("install", (e) => e.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  const match = url.pathname.match(/^\/av-media\/([a-f0-9-]{36})\/(\d+)$/);
  if (match && url.origin === self.location.origin) {
    e.respondWith(streamMedia(e.request, match[1], Number(match[2])));
    return;
  }
  if (e.request.mode === "navigate")
    e.respondWith(
      fetch(e.request, { cache: "no-cache" }).catch(
        () =>
          new Response(
            "Aerovhyn requires a connection. Reconnect and refresh.",
            { headers: { "Content-Type": "text/plain" } },
          ),
      ),
    );
});
self.addEventListener("push", (e) => {
  const { topic = "Workspace", testId, preview } = e.data?.json() ?? {};
  e.waitUntil((async () => {
    let shown = false;
    try {
      const title = preview ? preview.sender + (topic === "Tasks" ? " · Task comment" : " · Chat") : topic;
      await self.registration.showNotification("Aerovhyn · " + title, {
        body: testId ? "Notifications are working on this device."
          : preview?.text || "Open your workspace to see what changed.",
        icon: "/app192.png",
        data: topic,
      });
      shown = true;
    } finally {
      if (testId) {
        const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        for (const client of windows)
          client.postMessage({ type: "alertReceipt", testId, shown });
      }
    }
  })());
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    (async () => {
      const open = (
        await self.clients.matchAll({
          type: "window",
          includeUncontrolled: true,
        })
      )[0];
      if (open) {
        await open.focus();
        open.postMessage(e.notification.data);
        return;
      }
      await self.clients.openWindow(
        "/?open=" + encodeURIComponent(e.notification.data),
      );
    })(),
  );
});

async function streamMedia(req, id, size) {
  const chunk = 3 * 1024 ** 2,
    range = req.headers.get("Range");
  const spec = range?.match(/^bytes=(\d*)-(\d*)$/);
  const start = spec
    ? spec[1]
      ? Number(spec[1])
      : Math.max(0, size - Number(spec[2]))
    : 0;
  const end =
    spec?.[1] && spec[2] ? Math.min(size - 1, Number(spec[2])) : size - 1;
  if (size <= chunk || size > 2 * 1024 ** 3 || start > end || (range && !spec))
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": "bytes */" + size },
    });
  const abort = new AbortController();
  let index = Math.floor(start / chunk);
  async function part(i) {
    const r = await fetch("/.netlify/functions/api", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "media", id, index: i }),
      signal: abort.signal,
      cache: "no-store",
    });
    if (!r.ok) throw Error("Media access failed");
    return r;
  }
  let first;
  try {
    first = await part(index);
  } catch {
    return new Response(null, { status: 403 });
  }
  const headers = {
    "Cache-Control": "private, no-store",
    "Accept-Ranges": "bytes",
    "Content-Length": String(end - start + 1),
    "Content-Type": first.headers.get("Content-Type"),
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox; default-src 'none'",
  };
  if (range)
    headers["Content-Range"] = "bytes " + start + "-" + end + "/" + size;
  const stream = new ReadableStream({
    async pull(controller) {
      const offset = index * chunk;
      const data = new Uint8Array(
        await (await (first || part(index))).arrayBuffer(),
      );
      first = null;
      if (data.length !== Math.min(chunk, size - offset))
        throw Error("Invalid media segment");
      controller.enqueue(
        data.subarray(
          Math.max(0, start - offset),
          Math.min(data.length, end - offset + 1),
        ),
      );
      index++;
      if (index * chunk > end) controller.close();
    },
    cancel() {
      abort.abort();
    },
  });
  return new Response(stream, { status: range ? 206 : 200, headers });
}
