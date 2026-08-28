// Otto 알림 — 서비스워커
//
// 하는 일은 둘뿐입니다: 푸시가 오면 알림을 띄우고, 그걸 누르면 페이지를 엽니다.
// 캐시는 두지 않습니다 — 알림 목록은 늘 새것이어야 하고, 오프라인에서 볼 값이 없습니다.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
    // 밖에서 오는 데이터라 모양을 믿지 않습니다. 깨져 있어도 알림은 띄웁니다 —
    // userVisibleOnly 로 구독했기 때문에 조용히 넘기면 브라우저가 구독을 끊습니다.
    let data = {};
    try { data = event.data ? event.data.json() : {}; } catch { data = {}; }

    const title = typeof data.title === "string" && data.title.trim() ? data.title : "Otto 알림";
    const body = typeof data.body === "string" ? data.body : "";

    event.waitUntil(self.registration.showNotification(title, {
        body,
        icon: "icon-192.png",
        badge: "icon-192.png",
        tag: typeof data.key === "string" ? data.key : undefined,
        data: { key: data.key ?? null },
    }));
});

self.addEventListener("notificationclick", (event) => {
    event.notification.close();

    event.waitUntil((async () => {
        const url = new URL("./", self.location.href).href;
        const tabs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });

        for (const tab of tabs) {
            if (tab.url.startsWith(url)) return tab.focus();
        }
        return self.clients.openWindow(url);
    })());
});
