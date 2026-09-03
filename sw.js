// Otto 알림 — 서비스워커 (물러나는 중, 2026-09-03)
//
// PWA 를 접었습니다. 알림은 안드로이드 앱(Otto APK · FCM)이 받습니다.
// 이 파일이 하는 일은 하나뿐입니다 — **스스로 등록을 지웁니다.**
//
// 왜 파일을 그냥 지우지 않는가: 이미 이 페이지를 열어둔 브라우저에는 옛 서비스워커가
// 등록된 채로 남아 있습니다. 파일을 지우면 브라우저가 새것을 못 받아 옛것이 그대로
// 살아 있고, 서버가 안 보내도 등록만 남습니다. 새것을 한 번 내보내 스스로 물러나게 합니다.

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
    event.waitUntil((async () => {
        await self.registration.unregister();

        // 열려 있던 탭을 새로고침해 서비스워커 없는 페이지로 돌려놓습니다.
        const tabs = await self.clients.matchAll({ type: "window" });
        for (const tab of tabs) tab.navigate(tab.url);
    })());
});
