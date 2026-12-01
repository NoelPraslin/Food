-- FOODLOG 1.0 — Supabase SQL
-- À exécuter dans Supabase > SQL Editor > New query.
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  created_at timestamptz not null default now()
);

create table if not exists public.tastings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 160),
  category text not null default 'Autre',
  place_name text,
  location_text text,
  tasted_on date,
  price_eur numeric(10,2) check (price_eur is null or price_eur >= 0),
  rating numeric(3,1) not null default 8 check (rating >= 0 and rating <= 10),
  notes text,
  photo_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists tastings_user_date_idx
  on public.tastings(user_id, tasted_on desc);
create index if not exists tastings_user_category_idx
  on public.tastings(user_id, category);

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end;
$$;

drop trigger if exists tastings_updated_at on public.tastings;
create trigger tastings_updated_at before update on public.tastings
for each row execute function public.set_updated_at();

-- Crée automatiquement une fiche profil à l'inscription.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'display_name', ''));
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute procedure public.handle_new_user();

alter table public.profiles enable row level security;
alter table public.tastings enable row level security;

drop policy if exists "profile_select_own" on public.profiles;
create policy "profile_select_own" on public.profiles
for select to authenticated using (id = (select auth.uid()));
drop policy if exists "profile_update_own" on public.profiles;
create policy "profile_update_own" on public.profiles
for update to authenticated using (id = (select auth.uid()))
with check (id = (select auth.uid()));

drop policy if exists "tastings_select_own" on public.tastings;
create policy "tastings_select_own" on public.tastings
for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "tastings_insert_own" on public.tastings;
create policy "tastings_insert_own" on public.tastings
for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "tastings_update_own" on public.tastings;
create policy "tastings_update_own" on public.tastings
for update to authenticated using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));
drop policy if exists "tastings_delete_own" on public.tastings;
create policy "tastings_delete_own" on public.tastings
for delete to authenticated using (user_id = (select auth.uid()));

-- Bucket privé pour les photos. Taille max 12 Mo, images uniquement.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('foodlog-photos', 'foodlog-photos', false, 12582912,
        array['image/jpeg','image/png','image/webp','image/heic'])
on conflict (id) do update set public = false,
  file_size_limit = 12582912,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','image/heic'];

drop policy if exists "foodlog_photo_read_own" on storage.objects;
create policy "foodlog_photo_read_own" on storage.objects
for select to authenticated
using (bucket_id = 'foodlog-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "foodlog_photo_insert_own" on storage.objects;
create policy "foodlog_photo_insert_own" on storage.objects
for insert to authenticated
with check (bucket_id = 'foodlog-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "foodlog_photo_update_own" on storage.objects;
create policy "foodlog_photo_update_own" on storage.objects
for update to authenticated
using (bucket_id = 'foodlog-photos' and (storage.foldername(name))[1] = (select auth.uid())::text)
with check (bucket_id = 'foodlog-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "foodlog_photo_delete_own" on storage.objects;
create policy "foodlog_photo_delete_own" on storage.objects
for delete to authenticated
using (bucket_id = 'foodlog-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Important : ne désactive pas RLS et ne rends pas le bucket public.
