// Otto 알림 — 넣는 문 하나 (Supabase Edge Function)
//
// 알림이 들어오는 길은 여기 하나입니다. PC 의 Otto 도, 클라우드에서 도는 프로젝트도
// 같은 문으로 들어옵니다. 표에 넣고, 새로 들어온 것이면 구독된 폰들에 푸시를 보냅니다.
//
// **비밀은 헤더 하나입니다** (`x-otto-secret`). anon 키로는 이 표에 아무것도 못 넣습니다 —
// 페이지에 박히는 키라 공개된 것으로 보고, 넣는 권한은 여기에만 둡니다.
//
// 같은 `key` 는 두 번 안 들어갑니다. 그래서 부르는 쪽이 "이미 올렸나"를 기억할 필요가 없고,
// 그냥 다시 불러도 조용히 넘어갑니다(푸시도 다시 안 갑니다).
//
// ── 고친 뒤에는 배포해야 돕니다 ──
// 이 PC 에는 supabase CLI 가 없습니다(2026-09-01·09-02 두 번 확인). 설치하지 말고
// **대시보드로** 하세요 — 그게 여태 해온 길입니다.
//   supabase.com → Otto-alerts 프로젝트 → 왼쪽 Edge Functions → ingest
//   → 코드 전부 지우고 이 파일 전체를 붙여넣기 → Deploy
// CLI 를 쓰고 싶으면 설치 없이 npx 로도 됩니다:
//   npx supabase functions deploy ingest --project-ref eszatvknlmwedndzkrjs

import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3";

const SECRET = Deno.env.get("OTTO_INGEST_SECRET") ?? "";
const VAPID_PUBLIC = Deno.env.get("VAPID_PUBLIC_KEY") ?? "";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE_KEY") ?? "";
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") ?? "mailto:otto@example.com";

// FCM (2026-08-31, Otto 안드로이드 앱). Firebase 서비스 계정 JSON 통째입니다.
// 없으면 FCM 길만 조용히 닫히고 웹푸시는 그대로 갑니다 — VAPID 와 같은 태도입니다.
const FCM_ACCOUNT = (() => {
    try {
        const raw = Deno.env.get("FCM_SERVICE_ACCOUNT");
        if (!raw) return null;
        const j = JSON.parse(raw);
        return (j.client_email && j.private_key && j.project_id)
            ? { email: j.client_email as string, key: j.private_key as string, project: j.project_id as string }
            : null;
    } catch {
        return null;
    }
})();

const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

if (VAPID_PUBLIC && VAPID_PRIVATE) {
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);
}

const LEVELS = new Set(["info", "warn", "error"]);

function bad(status: number, message: string): Response {
    return new Response(JSON.stringify({ ok: false, error: message }), {
        status,
        headers: { "content-type": "application/json" },
    });
}

Deno.serve(async (req) => {
    if (req.method !== "POST") return bad(405, "POST 만 받습니다");

    // 비밀이 안 정해져 있으면 아예 안 받습니다 — 빈 비밀로 열려 있는 것이
    // 제일 나쁜 상태입니다.
    if (!SECRET) return bad(500, "OTTO_INGEST_SECRET 이 설정되지 않았습니다");
    if (req.headers.get("x-otto-secret") !== SECRET) return bad(401, "비밀이 맞지 않습니다");

    let payload: Record<string, unknown>;
    try {
        payload = await req.json();
    } catch {
        return bad(400, "json 이 아닙니다");
    }

    // 밖에서 오는 데이터라 모양을 믿지 않습니다. 모자라면 채우고, 이상하면 자릅니다.
    const str = (v: unknown, max: number): string | null => {
        if (typeof v !== "string") return null;
        const t = v.trim();
        return t.length === 0 ? null : t.slice(0, max);
    };

    const title = str(payload.title, 200);
    if (!title) return bad(400, "title 이 필요합니다");

    const key = str(payload.key, 200) ?? crypto.randomUUID();
    const levelRaw = (str(payload.level, 20) ?? "info").toLowerCase();
    const level = LEVELS.has(levelRaw)
        ? levelRaw
        : levelRaw === "warning" ? "warn" : levelRaw === "danger" ? "error" : "info";

    const at = str(payload.ts, 40) ?? str(payload.at, 40);
    const row = {
        key,
        at: at && !Number.isNaN(Date.parse(at)) ? new Date(at).toISOString() : new Date().toISOString(),
        project: str(payload.project, 100) ?? "",
        level,
        title,
        body: str(payload.body, 2000),
        action: str(payload.action, 1000),
        image: str(payload.image, 1000),
        source: str(payload.source, 100) ?? "",
    };

    // 새로 들어온 것만 돌아옵니다. 이미 있던 key 면 data 가 비고, 푸시도 안 보냅니다.
    const { data, error } = await supabase
        .from("alerts")
        .upsert(row, { onConflict: "key", ignoreDuplicates: true })
        .select()
        .maybeSingle();

    if (error) return bad(500, error.message);
    if (!data) {
        return new Response(JSON.stringify({ ok: true, inserted: false }), {
            headers: { "content-type": "application/json" },
        });
    }

    // 두 길로 보냅니다 — 웹푸시(PWA)와 FCM(안드로이드 앱). sent 는 둘의 합이라
    // "안 보냈다 / 폰이 안 띄운다"를 가르는 눈금 역할은 그대로입니다.
    const [sentWeb, sentFcm] = await Promise.all([sendPush(row), sendFcm(row)]);
    const sent = sentWeb + sentFcm;

    return new Response(JSON.stringify({ ok: true, inserted: true, sent, sentWeb, sentFcm }), {
        headers: { "content-type": "application/json" },
    });
});

/// 구독된 기기 전부에 보냅니다. 하나가 실패해도 나머지는 갑니다 —
/// 410(사라짐)·404 는 죽은 구독이라 그 자리에서 지웁니다.
async function sendPush(row: Record<string, unknown>): Promise<number> {
    if (!VAPID_PUBLIC || !VAPID_PRIVATE) return 0;

    const { data: subs } = await supabase
        .from("push_subscriptions")
        .select("id, endpoint, p256dh, auth");

    if (!subs || subs.length === 0) return 0;

    const payload = JSON.stringify({
        title: row.project ? `[${row.project}] ${row.title}` : row.title,
        body: row.body ?? "",
        level: row.level,
        key: row.key,
    });

    let sent = 0;

    await Promise.all(subs.map(async (s) => {
        try {
            await webpush.sendNotification(
                { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
                payload,
            );
            sent++;
        } catch (e) {
            const status = (e as { statusCode?: number }).statusCode;
            if (status === 404 || status === 410) {
                await supabase.from("push_subscriptions").delete().eq("id", s.id);
            }
        }
    }));

    return sent;
}

// ============================================================
// FCM (안드로이드 앱 길)
//
// 서비스 계정으로 구글 OAuth 토큰을 받아 FCM HTTP v1 로 보냅니다.
// priority HIGH — 폰이 잠들어(도즈) 있어도 바로 깨워 전달합니다. PWA 시절
// "앱을 한 번 열어야 온다" 문제(2026-08-31, Chrome 배터리 최적화)가 이 길에는 없습니다.
// ============================================================

let fcmToken: { value: string; exp: number } | null = null;

/// 서비스 계정 JWT → 액세스 토큰. 만료 5분 전까지 재사용합니다 —
/// 호출마다 새로 받으면 알림 하나에 왕복이 둘씩 늘어납니다.
async function fcmAccessToken(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    if (fcmToken && fcmToken.exp - 300 > now) return fcmToken.value;

    const b64url = (b: ArrayBuffer | Uint8Array) =>
        btoa(String.fromCharCode(...new Uint8Array(b)))
            .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
    const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));

    const unsigned = enc({ alg: "RS256", typ: "JWT" }) + "." + enc({
        iss: FCM_ACCOUNT!.email,
        scope: "https://www.googleapis.com/auth/firebase.messaging",
        aud: "https://oauth2.googleapis.com/token",
        iat: now,
        exp: now + 3600,
    });

    // PEM(pkcs8) → CryptoKey. private_key 의 \n 은 secrets 를 지나며 글자 그대로일 수 있어 되살립니다.
    const pem = FCM_ACCOUNT!.key.replaceAll("\\n", "\n")
        .replace("-----BEGIN PRIVATE KEY-----", "").replace("-----END PRIVATE KEY-----", "")
        .replaceAll(/\s/g, "");
    const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
    const cryptoKey = await crypto.subtle.importKey(
        "pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"],
    );
    const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", cryptoKey, new TextEncoder().encode(unsigned));
    const jwt = unsigned + "." + b64url(sig);

    const res = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: `grant_type=${encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer")}&assertion=${jwt}`,
    });
    if (!res.ok) throw new Error(`토큰 발급 실패 ${res.status}: ${await res.text()}`);
    const tok = await res.json();

    fcmToken = { value: tok.access_token, exp: now + (tok.expires_in ?? 3600) };
    return fcmToken.value;
}

/// 등록된 기기 전부에 보냅니다. 하나가 실패해도 나머지는 갑니다 —
/// UNREGISTERED(앱 삭제·토큰 교체)는 죽은 토큰이라 그 자리에서 지웁니다.
async function sendFcm(row: Record<string, unknown>): Promise<number> {
    if (!FCM_ACCOUNT) return 0;

    const { data: tokens } = await supabase.from("fcm_tokens").select("id, token");
    if (!tokens || tokens.length === 0) return 0;

    let access: string;
    try {
        access = await fcmAccessToken();
    } catch {
        return 0; // 인증이 죽어도 웹푸시 길은 이미 나갔습니다.
    }

    let sent = 0;

    await Promise.all(tokens.map(async (t) => {
        try {
            const res = await fetch(
                `https://fcm.googleapis.com/v1/projects/${FCM_ACCOUNT.project}/messages:send`,
                {
                    method: "POST",
                    headers: { authorization: `Bearer ${access}`, "content-type": "application/json" },
                    body: JSON.stringify({
                        message: {
                            token: t.token,
                            android: { priority: "HIGH" },
                            // notification 필드를 일부러 안 씁니다(2026-09-01, data-only 전환).
                            // 있으면 앱이 뒤에 있을 때 시스템이 직접 그려버려, 앱의 알림바
                            // 그룹화(프로젝트별 묶음·[프로젝트명] 접두)가 못 돕니다.
                            // data-only 는 뒤에서도 앱(OttoMessagingService)을 깨웁니다.
                            // 칸 이름은 앱과의 계약입니다(클라우드-알림-계약.md 「Otto 계열
                            // 내부 규약」) — 한쪽만 바꾸지 말 것. 값은 FCM 규약상 전부 문자열.
                            data: {
                                key: String(row.key),
                                title: String(row.title),          // 접두 없이 — 접두는 앱이 붙입니다
                                body: String(row.body ?? ""),
                                project: String(row.project ?? ""),
                                level: String(row.level),
                                action: String(row.action ?? ""),
                                image: String(row.image ?? ""),   // 빈 문자열이면 앱이 사진 없이 그립니다
                            },
                        },
                    }),
                },
            );
            if (res.ok) {
                sent++;
                return;
            }
            const body = await res.text();
            if (res.status === 404 || body.includes("UNREGISTERED")) {
                await supabase.from("fcm_tokens").delete().eq("id", t.id);
            }
        } catch {
            // 이 기기 하나만 건너뜁니다.
        }
    }));

    return sent;
}
