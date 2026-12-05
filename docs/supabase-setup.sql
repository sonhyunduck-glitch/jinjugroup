-- 진주장례식장 업무공유 시스템 - Supabase 무료 DB 초기 테이블 SQL
-- 1. https://supabase.com 에서 무료 프로젝트 생성
-- 2. 좌측 메뉴 [SQL Editor] -> New Query -> 아래 SQL 붙여넣기 후 Run 클릭
-- 3. Project Settings -> API 에서 Project URL 과 anon public key 를 앱 [저장소 설정]에 입력

create table if not exists public.jinju_store (
  id text primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.jinju_store enable row level security;

grant usage on schema public to anon, authenticated;
grant select, insert, update on table public.jinju_store to anon, authenticated;

-- 내부 직원 공유용 읽기/쓰기 정책 (외부 공개 시 Supabase Auth 연동 권장)
drop policy if exists "jinju_store_read" on public.jinju_store;
create policy "jinju_store_read"
  on public.jinju_store for select
  using (true);

drop policy if exists "jinju_store_insert" on public.jinju_store;
create policy "jinju_store_insert"
  on public.jinju_store for insert
  with check (true);

drop policy if exists "jinju_store_update" on public.jinju_store;
create policy "jinju_store_update"
  on public.jinju_store for update
  using (true)
  with check (true);
