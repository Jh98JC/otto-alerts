// Otto 알림 — 폰에서 보는 쪽
//
// 하는 일은 넷입니다: 로그인 · 목록 보기 · 읽음 표시 · 푸시 구독.
// **넣는 일은 여기서 안 합니다** — 알림을 만드는 것은 Otto 와 클라우드 프로젝트고,
// 그쪽은 ingest 함수를 지납니다. 이 페이지의 anon 키로는 아무것도 못 넣습니다.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cfg = window.OTTO ?? {};
const sb = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);

const $ = (id) => document.getElementById(id);
const els = {
    login: $("login"), app: $("app"), msg: $("msg"), state: $("state"),
    email: $("email"), password: $("password"),
    inBtn: $("inBtn"), outBtn: $("outBtn"), pushBtn: $("pushBtn"),
    allReadBtn: $("allReadBtn"), refreshBtn: $("refreshBtn"),
    list: $("list"), empty: $("empty"), chips: $("chips"), badge: $("badge"),
};

let alerts = [];
let filter = null;      // null = 전체
let openKey = null;     // 펼쳐 놓은 줄

// ============================================================
// 로그인
// ============================================================

sb.auth.onAuthStateChange((_e, session) => paintAuth(session));
sb.auth.getSession().then(({ data }) => paintAuth(data.session));

function paintAuth(session) {
    const on = !!session;
    els.login.hidden = on;
    els.app.hidden = !on;
    els.outBtn.hidden = !on;
    els.pushBtn.hidden = !on;

    if (on) {
        load();
        refreshPushButton();
    }
}

els.inBtn.onclick = async () => {
    els.inBtn.disabled = true;
    say("");
    const { error } = await sb.auth.signInWithPassword({
        email: els.email.value.trim(),
        password: els.password.value,
    });
    els.inBtn.disabled = false;
    if (error) say("로그인하지 못했습니다: " + error.message);
};

els.outBtn.onclick = () => sb.auth.signOut();

// ============================================================
// 목록
// ============================================================

els.refreshBtn.onclick = () => load();

// 화면으로 돌아올 때마다 다시 읽습니다. 푸시를 눌러 들어온 경우도 이 길로 최신이 됩니다.
document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !els.app.hidden) load();
});

async function load() {
    els.state.textContent = "읽는 중...";

    const { data, error } = await sb
        .from("alerts")
        .select("*")
        .order("at", { ascending: false })
        .limit(200);

    if (error) { els.state.textContent = ""; say("목록을 읽지 못했습니다: " + error.message); return; }

    alerts = data ?? [];
    els.state.textContent = "";
    say("");
    paint();
}

function paint() {
    const unread = alerts.filter((a) => !a.read_at).length;
    els.badge.textContent = String(unread);
    els.badge.hidden = unread === 0;
    els.allReadBtn.disabled = unread === 0;

    paintChips();

    const shown = filter ? alerts.filter((a) => (a.project || "") === filter) : alerts;

    els.list.hidden = shown.length === 0;
    els.empty.hidden = shown.length !== 0;
    els.list.replaceChildren(...shown.map(rowOf));
}

function paintChips() {
    const names = [...new Set(alerts.map((a) => a.project).filter(Boolean))].sort();
    if (names.length < 2) { els.chips.replaceChildren(); return; }

    const chip = (label, value) => {
        const b = document.createElement("button");
        b.className = "chip";
        b.textContent = label;
        b.setAttribute("aria-pressed", String(filter === value));
        b.onclick = () => { filter = filter === value ? null : value; paint(); };
        return b;
    };

    els.chips.replaceChildren(chip("전체", null), ...names.map((n) => chip(n, n)));
}

function rowOf(a) {
    const el = document.createElement("button");
    el.className = "row " + (a.read_at ? "read" : "unread");

    const top = document.createElement("div");
    top.className = "top";

    const dot = document.createElement("span");
    dot.className = "dot " + (a.level || "info");

    const title = document.createElement("span");
    title.className = "title";
    title.textContent = a.title;

    const when = document.createElement("span");
    when.className = "when";
    when.textContent = shortTime(a.at);

    top.append(dot, title, when);
    el.append(top);

    if (a.project) {
        const meta = document.createElement("div");
        meta.className = "meta";
        meta.textContent = a.project;
        el.append(meta);
    }

    if (openKey === a.key && (a.body || a.action)) {
        const body = document.createElement("div");
        body.className = "body";
        body.textContent = a.body ?? "";

        // action 은 글자일 뿐입니다. http(s) 로 시작할 때만 링크로 만들고,
        // 그 밖의 것(파일 경로 등)은 그대로 보여주기만 합니다 — 폰에서는 열 수 없습니다.
        if (a.action) {
            const line = document.createElement("div");
            line.style.marginTop = "8px";
            if (/^https?:\/\//i.test(a.action)) {
                const link = document.createElement("a");
                link.href = a.action;
                link.textContent = "열기";
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                line.append(link);
            } else {
                line.className = "note";
                line.textContent = a.action;
            }
            body.append(line);
        }

        el.append(body);
    }

    el.onclick = () => {
        openKey = openKey === a.key ? null : a.key;
        if (!a.read_at) markRead(a);
        else paint();
    };

    return el;
}

async function markRead(a) {
    a.read_at = new Date().toISOString();
    paint();

    const { error } = await sb.from("alerts").update({ read_at: a.read_at }).eq("id", a.id);
    if (error) { a.read_at = null; paint(); say("읽음 표시를 못 했습니다: " + error.message); }
}

els.allReadBtn.onclick = async () => {
    const unread = alerts.filter((a) => !a.read_at);
    if (unread.length === 0) return;

    const now = new Date().toISOString();
    unread.forEach((a) => (a.read_at = now));
    paint();

    const { error } = await sb.from("alerts").update({ read_at: now })
        .in("id", unread.map((a) => a.id));

    if (error) { say("읽음 표시를 못 했습니다: " + error.message); load(); }
};

// ============================================================
// 푸시 구독
//
// 구독 주소는 브라우저 사정으로 바뀝니다. 그래서 페이지를 열 때마다 다시 등록합니다 —
// endpoint 가 열쇠라 같은 것이면 갱신되고 늘어나지 않습니다.
// ============================================================

const pushOk = "serviceWorker" in navigator && "PushManager" in window;

async function refreshPushButton() {
    if (!pushOk) {
        els.pushBtn.hidden = true;
        say("이 브라우저는 웹 푸시를 지원하지 않습니다. 크롬으로 열어주세요.");
        return;
    }

    const reg = await navigator.serviceWorker.register("sw.js");
    const sub = await reg.pushManager.getSubscription();

    if (sub && Notification.permission === "granted") {
        els.pushBtn.textContent = "알림 켜짐";
        els.pushBtn.disabled = true;
        await saveSubscription(sub);          // 바뀌었을 수 있으니 매번 갱신
    } else {
        els.pushBtn.textContent = "알림 받기";
        els.pushBtn.disabled = false;
    }
}

els.pushBtn.onclick = async () => {
    els.pushBtn.disabled = true;
    try {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
            say("알림이 거부돼 있습니다. 브라우저 설정에서 이 사이트의 알림을 허용해 주세요.");
            els.pushBtn.disabled = false;
            return;
        }

        const reg = await navigator.serviceWorker.register("sw.js");
        const sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(cfg.vapidPublicKey),
        });

        await saveSubscription(sub);
        els.pushBtn.textContent = "알림 켜짐";
    } catch (e) {
        say("알림을 켜지 못했습니다: " + (e?.message ?? e));
        els.pushBtn.disabled = false;
    }
};

async function saveSubscription(sub) {
    const json = sub.toJSON();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return;

    const { error } = await sb.from("push_subscriptions").upsert({
        endpoint: json.endpoint,
        p256dh: json.keys.p256dh,
        auth: json.keys.auth,
        user_id: user.id,
        label: navigator.userAgent.slice(0, 100),
        last_seen: new Date().toISOString(),
    }, { onConflict: "endpoint" });

    if (error) say("구독을 저장하지 못했습니다: " + error.message);
}

// ============================================================

function urlBase64ToUint8Array(base64) {
    const padded = (base64 + "=".repeat((4 - base64.length % 4) % 4))
        .replace(/-/g, "+").replace(/_/g, "/");
    const raw = atob(padded);
    return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

function shortTime(iso) {
    const d = new Date(iso);
    const mins = Math.floor((Date.now() - d.getTime()) / 60000);
    if (mins < 1) return "방금";
    if (mins < 60) return mins + "분 전";
    if (mins < 60 * 24) return Math.floor(mins / 60) + "시간 전";
    return `${d.getMonth() + 1}/${d.getDate()}`;
}

function say(text) { els.msg.textContent = text; }
