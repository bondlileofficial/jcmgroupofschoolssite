-- Run in the Supabase SQL Editor for the project used by the dashboard.
create table if not exists public.jcm_user_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  picture text not null check (
    picture like 'data:image/jpeg;base64,%' and char_length(picture) <= 300000
  ),
  updated_at timestamptz not null default now()
);

alter table public.jcm_user_profiles enable row level security;

drop policy if exists "users read own profile picture" on public.jcm_user_profiles;
create policy "users read own profile picture" on public.jcm_user_profiles
  for select to authenticated using (auth.uid() = user_id);

drop policy if exists "users insert own profile picture" on public.jcm_user_profiles;
create policy "users insert own profile picture" on public.jcm_user_profiles
  for insert to authenticated with check (auth.uid() = user_id);

drop policy if exists "users update own profile picture" on public.jcm_user_profiles;
create policy "users update own profile picture" on public.jcm_user_profiles
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

grant select, insert, update on public.jcm_user_profiles to authenticated;
