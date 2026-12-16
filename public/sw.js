self.addEventListener("install", (e) => e.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  if (e.request.mode === "navigate")
    e.respondWith(
      fetch(e.request).catch(
        () =>
          new Response(
            "Aerovhyn requires a connection. Reconnect and refresh.",
            { headers: { "Content-Type": "text/plain" } },
          ),
      ),
    );
});
self.addEventListener("push", (e) => {
  const topic = e.data?.json()?.topic || "Workspace";
  e.waitUntil(
    self.registration.showNotification("Aerovhyn · " + topic, {
      body: "Open your workspace to see what changed.",
      icon: "/app192.png",
      data: topic,
    }),
  );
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
