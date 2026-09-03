-- Otto 알림 — 표 둘과 잠금장치
-- Supabase SQL Editor 에 통째로 붙여넣고 실행합니다. 두 번 실행해도 안전합니다.

-- ============================================================
-- 알림
--
-- key 는 "이 알림 한 건"의 이름표입니다. 같은 key 는 두 번 안 들어갑니다.
-- Otto 는 PC 이름 + 파일 이름으로, 클라우드에서 만드는 쪽은 자기 방식으로 짓습니다.
-- 이것 덕분에 무엇을 올렸는지 따로 적어둘 필요가 없습니다 — 다시 올려도 조용히 무시됩니다.
-- ============================================================

create table if not exists public.alerts (
    id         uuid        primary key default gen_random_uuid(),
    key        text        not null unique,
    at         timestamptz not null default now(),
    project    text        not null default '',
    level      text        not null default 'info',
    title      text        not null,
    body       text,
    action     text,
    image      text,
    source     text        not null default '',
    read_at    timestamptz,
    created_at timestamptz not null default now(),

    constraint alerts_level_check check (level in ('info', 'warn', 'error')),
    constraint alerts_title_check check (length(btrim(title)) > 0)
);

-- 이미 만들어진 표에는 위 create 가 칸을 안 늘립니다. 그래서 따로 한 줄 더 둡니다
-- (2026-09-02, 알림 사진). 두 번 실행해도 안전합니다.
alter table public.alerts add column if not exists image text;

create index if not exists alerts_at_idx on public.alerts (at desc);

-- ============================================================
-- 푸시 구독 (웹푸시 — **2026-09-03 부터 안 씁니다**)
--
-- PWA 를 접었습니다. 이 표를 읽거나 쓰는 코드는 이제 없습니다(ingest 에서 걷어냈고
-- 페이지도 안내만 남았습니다). **표와 정책은 일부러 남겨둡니다** — 지워서 얻는 것이
-- 없고, 되돌릴 일이 생기면 그대로 쓸 수 있습니다.
--
-- 아래는 쓰던 시절의 설명입니다.
-- 브라우저가 만들어준 주소입니다. 기기마다 하나씩 생기고, 브라우저 사정으로 바뀝니다 —
-- 그래서 페이지를 열 때마다 다시 등록하고(upsert) last_seen 을 갱신했습니다.
-- 보낼 때 410/404 가 오면 죽은 구독이라 함수가 지웠습니다.
-- ============================================================

create table if not exists public.push_subscriptions (
    id         uuid        primary key default gen_random_uuid(),
    endpoint   text        not null unique,
    p256dh     text        not null,
    auth       text        not null,
    user_id    uuid        references auth.users (id) on delete cascade,
    label      text,
    created_at timestamptz not null default now(),
    last_seen  timestamptz not null default now()
);

-- ============================================================
-- 잠금장치 (RLS)
--
-- 원칙 하나입니다 — **넣는 것은 함수만, 보는 것은 로그인한 나만.**
-- anon 키는 페이지에 박혀 공개되므로, 그 키로 할 수 있는 일이 없어야 합니다.
-- 아래 정책은 전부 authenticated(로그인한 사람)에게만 열려 있고,
-- ingest 함수는 service_role 로 들어와 RLS 를 지나갑니다.
-- ============================================================

alter table public.alerts             enable row level security;
alter table public.push_subscriptions enable row level security;

drop policy if exists "alerts 는 로그인해야 본다"   on public.alerts;
drop policy if exists "alerts 읽음 표시는 로그인만" on public.alerts;

create policy "alerts 는 로그인해야 본다"
    on public.alerts for select
    to authenticated
    using (true);

-- 폰에서 읽음 표시를 하려면 update 가 필요합니다. 내용은 못 바꾸게
-- 열어주는 것은 read_at 하나뿐 — 나머지 칸은 아래 트리거가 되돌립니다.
create policy "alerts 읽음 표시는 로그인만"
    on public.alerts for update
    to authenticated
    using (true)
    with check (true);

create or replace function public.alerts_only_read_at()
returns trigger
language plpgsql
as $$
begin
    -- 읽음 표시 말고는 아무것도 못 바꿉니다. 페이지가 실수로(또는 남의 손에)
    -- 제목이나 시각을 고쳐도 여기서 원래 값으로 되돌아갑니다.
    new.key        := old.key;
    new.at         := old.at;
    new.project    := old.project;
    new.level      := old.level;
    new.title      := old.title;
    new.body       := old.body;
    new.action     := old.action;
    new.image      := old.image;
    new.source     := old.source;
    new.created_at := old.created_at;
    return new;
end;
$$;

drop trigger if exists alerts_only_read_at on public.alerts;
create trigger alerts_only_read_at
    before update on public.alerts
    for each row execute function public.alerts_only_read_at();

drop policy if exists "구독은 내 것만 본다"   on public.push_subscriptions;
drop policy if exists "구독은 내가 등록한다" on public.push_subscriptions;
drop policy if exists "구독은 내가 갱신한다" on public.push_subscriptions;
drop policy if exists "구독은 내가 지운다"   on public.push_subscriptions;

create policy "구독은 내 것만 본다"
    on public.push_subscriptions for select
    to authenticated
    using (user_id = auth.uid());

create policy "구독은 내가 등록한다"
    on public.push_subscriptions for insert
    to authenticated
    with check (user_id = auth.uid());

create policy "구독은 내가 갱신한다"
    on public.push_subscriptions for update
    to authenticated
    using (user_id = auth.uid())
    with check (user_id = auth.uid());

create policy "구독은 내가 지운다"
    on public.push_subscriptions for delete
    to authenticated
    using (user_id = auth.uid());

-- ============================================================
-- FCM 토큰 (2026-08-31, Otto 안드로이드 앱)
--
-- **알림이 가는 유일한 길입니다**(2026-09-03, 웹푸시를 접은 뒤). Otto 앱(APK)이
-- FCM 에서 받은 토큰을 여기 등록하고, ingest 가 이 표에만 보냅니다.
-- 토큰도 기기 사정으로 바뀌므로 앱이 열릴 때마다 다시 등록(upsert)합니다.
-- 보낼 때 UNREGISTERED 가 오면 죽은 토큰이라 함수가 지웁니다.
-- ============================================================

create table if not exists public.fcm_tokens (
    id         uuid        primary key default gen_random_uuid(),
    token      text        not null unique,
    user_id    uuid        references auth.users (id) on delete cascade,
    label      text,
    created_at timestamptz not null default now(),
    last_seen  timestamptz not null default now()
);

alter table public.fcm_tokens enable row level security;

drop policy if exists "토큰은 내 것만 본다"   on public.fcm_tokens;
drop policy if exists "토큰은 내가 등록한다" on public.fcm_tokens;
drop policy if exists "토큰은 내가 갱신한다" on public.fcm_tokens;
drop policy if exists "토큰은 내가 지운다"   on public.fcm_tokens;

create policy "토큰은 내 것만 본다"
    on public.fcm_tokens for select
    to authenticated
    using (user_id = auth.uid());

create policy "토큰은 내가 등록한다"
    on public.fcm_tokens for insert
    to authenticated
    with check (user_id = auth.uid());

create policy "토큰은 내가 갱신한다"
    on public.fcm_tokens for update
    to authenticated
    using (user_id = auth.uid())
    with check (user_id = auth.uid());

create policy "토큰은 내가 지운다"
    on public.fcm_tokens for delete
    to authenticated
    using (user_id = auth.uid());
