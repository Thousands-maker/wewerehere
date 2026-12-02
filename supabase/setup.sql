-- WeWereHere: private group travel photos and posts.
-- Run this complete file in the Supabase SQL Editor as the project owner.
-- It is safe to rerun: existing trips, memberships, posts and files are retained.
-- This migration owns only wwh_* objects and the private wwh-media bucket.
-- Source guidance: https://supabase.com/docs/guides/database/postgres/row-level-security
--                  https://supabase.com/docs/guides/storage/security/access-control

begin;

create schema if not exists wwh_private;
revoke all on schema wwh_private from public, anon, authenticated;
grant usage on schema wwh_private to authenticated;

create table if not exists public.wwh_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Traveller'
    check (char_length(btrim(display_name)) between 1 and 60),
  created_at timestamptz not null default now()
);

create table if not exists public.wwh_trips (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  description text not null default '' check (char_length(description) <= 2000),
  start_date date,
  end_date date,
  created_by uuid not null references public.wwh_profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (start_date is null or end_date is null or end_date >= start_date)
);

create table if not exists public.wwh_members (
  trip_id uuid not null references public.wwh_trips(id) on delete cascade,
  user_id uuid not null references public.wwh_profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (trip_id, user_id)
);
create index if not exists wwh_members_user_trip_idx on public.wwh_members(user_id, trip_id);
create unique index if not exists wwh_members_one_owner_idx
  on public.wwh_members(trip_id) where role = 'owner';

create table if not exists public.wwh_media (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.wwh_trips(id) on delete cascade,
  user_id uuid not null references public.wwh_profiles(id) on delete cascade,
  storage_path text not null unique,
  filename text not null check (char_length(filename) between 1 and 255),
  mime_type text not null check (mime_type in (
    'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif',
    'image/heic', 'image/heif', 'video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v'
  )),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 52428800),
  taken_at timestamptz not null default now(),
  location text not null default '' check (char_length(location) <= 200),
  created_at timestamptz not null default now(),
  check (storage_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.[a-z0-9]{1,8}$'),
  check (split_part(storage_path, '/', 1) = trip_id::text),
  check (split_part(storage_path, '/', 2) = user_id::text)
);
create index if not exists wwh_media_trip_taken_idx on public.wwh_media(trip_id, taken_at desc, id);
create index if not exists wwh_media_user_idx on public.wwh_media(user_id);

create table if not exists public.wwh_posts (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.wwh_trips(id) on delete cascade,
  user_id uuid not null references public.wwh_profiles(id) on delete cascade,
  body text not null default '' check (char_length(body) <= 5000),
  location text not null default '' check (char_length(location) <= 200),
  taken_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists wwh_posts_trip_created_idx on public.wwh_posts(trip_id, created_at desc, id);
create index if not exists wwh_posts_user_idx on public.wwh_posts(user_id);

create table if not exists public.wwh_post_media (
  post_id uuid not null references public.wwh_posts(id) on delete cascade,
  media_id uuid not null references public.wwh_media(id) on delete cascade,
  position integer not null default 0 check (position >= 0 and position < 20),
  primary key (post_id, media_id),
  unique (post_id, position)
);
create index if not exists wwh_post_media_media_idx on public.wwh_post_media(media_id);

create table if not exists public.wwh_likes (
  post_id uuid not null references public.wwh_posts(id) on delete cascade,
  user_id uuid not null references public.wwh_profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index if not exists wwh_likes_user_idx on public.wwh_likes(user_id);

create table if not exists public.wwh_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.wwh_posts(id) on delete cascade,
  user_id uuid not null references public.wwh_profiles(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists wwh_comments_post_created_idx on public.wwh_comments(post_id, created_at, id);
create index if not exists wwh_comments_user_idx on public.wwh_comments(user_id);

-- Invite secrets are never selectable through the public Data API. Only a hash is stored.
create table if not exists wwh_private.wwh_invites (
  token_hash bytea primary key,
  trip_id uuid not null references public.wwh_trips(id) on delete cascade,
  created_by uuid not null references public.wwh_profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  revoked_at timestamptz
);
create index if not exists wwh_invites_trip_idx on wwh_private.wwh_invites(trip_id);
revoke all on wwh_private.wwh_invites from public, anon, authenticated;
alter table wwh_private.wwh_invites enable row level security;

-- Membership helpers run as the migration owner to avoid recursive RLS on members.
-- They accept a target only; the acting user always comes from the verified JWT.
create or replace function wwh_private.is_member(p_trip_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.wwh_members m
    where m.trip_id = p_trip_id and m.user_id = (select auth.uid())
  );
$$;

create or replace function wwh_private.is_owner(p_trip_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.wwh_members m
    where m.trip_id = p_trip_id and m.user_id = (select auth.uid()) and m.role = 'owner'
  );
$$;

create or replace function wwh_private.shares_trip(p_user_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select p_user_id = (select auth.uid()) or exists (
    select 1 from public.wwh_members mine
    join public.wwh_members theirs on theirs.trip_id = mine.trip_id
    where mine.user_id = (select auth.uid()) and theirs.user_id = p_user_id
  );
$$;

create or replace function wwh_private.can_read_post(p_post_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.wwh_posts p
    join public.wwh_members m on m.trip_id = p.trip_id
    where p.id = p_post_id and m.user_id = (select auth.uid())
  );
$$;

create or replace function wwh_private.can_edit_post(p_post_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.wwh_posts p
    join public.wwh_members m on m.trip_id = p.trip_id
    where p.id = p_post_id and p.user_id = (select auth.uid())
      and m.user_id = (select auth.uid())
  );
$$;

-- String comparison avoids unsafe casts on attacker-controlled Storage object names.
create or replace function wwh_private.can_read_path(p_path text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.wwh_members m
    where m.trip_id::text = split_part(p_path, '/', 1)
      and m.user_id = (select auth.uid())
  );
$$;

create or replace function wwh_private.valid_own_path(p_path text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select p_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.[a-z0-9]{1,8}$'
    and split_part(p_path, '/', 2) = (select auth.uid())::text
    and wwh_private.can_read_path(p_path);
$$;

-- Auth owns profile creation; clients can only edit their display name.
create or replace function wwh_private.on_auth_user_created()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.wwh_profiles(id, display_name)
  values (
    new.id,
    coalesce(nullif(left(btrim(new.raw_user_meta_data ->> 'display_name'), 60), ''), 'Traveller')
  ) on conflict (id) do nothing;
  return new;
end;
$$;
drop trigger if exists wwh_on_auth_user_created on auth.users;
create trigger wwh_on_auth_user_created after insert on auth.users
  for each row execute function wwh_private.on_auth_user_created();
insert into public.wwh_profiles(id, display_name)
select id, coalesce(nullif(left(btrim(raw_user_meta_data ->> 'display_name'), 60), ''), 'Traveller')
from auth.users on conflict (id) do nothing;

-- Enforce attachment integrity even when insertion happens inside a privileged RPC.
create or replace function wwh_private.check_attachment()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.wwh_posts p join public.wwh_media m
      on m.id = new.media_id and m.trip_id = p.trip_id and m.user_id = p.user_id
    where p.id = new.post_id
  ) then
    raise exception 'Attach only your own media from this trip.' using errcode = '23514';
  end if;
  return new;
end;
$$;
drop trigger if exists wwh_check_attachment on public.wwh_post_media;
create trigger wwh_check_attachment before insert or update on public.wwh_post_media
  for each row execute function wwh_private.check_attachment();

-- Row-level policies. Remove/recreate only this application's named policies.
alter table public.wwh_profiles enable row level security;
alter table public.wwh_trips enable row level security;
alter table public.wwh_members enable row level security;
alter table public.wwh_media enable row level security;
alter table public.wwh_posts enable row level security;
alter table public.wwh_post_media enable row level security;
alter table public.wwh_likes enable row level security;
alter table public.wwh_comments enable row level security;

-- Revoke broad/default table grants first. Identity and trip columns cannot be updated.
revoke all on public.wwh_profiles, public.wwh_trips, public.wwh_members,
  public.wwh_media, public.wwh_posts, public.wwh_post_media,
  public.wwh_likes, public.wwh_comments from public, anon, authenticated;
grant select on public.wwh_profiles, public.wwh_trips, public.wwh_members,
  public.wwh_media, public.wwh_posts, public.wwh_post_media,
  public.wwh_likes, public.wwh_comments to authenticated;
grant update(display_name) on public.wwh_profiles to authenticated;
grant update(name, description, start_date, end_date) on public.wwh_trips to authenticated;
grant insert, delete on public.wwh_media, public.wwh_likes, public.wwh_comments to authenticated;
grant delete on public.wwh_posts to authenticated;
grant update(taken_at, location) on public.wwh_media to authenticated;
grant update(body, location, taken_at) on public.wwh_posts to authenticated;
grant update(body) on public.wwh_comments to authenticated;
-- No direct trip/member/invite/post attachment writes: use the checked RPCs below.

drop policy if exists wwh_profiles_read on public.wwh_profiles;
create policy wwh_profiles_read on public.wwh_profiles for select to authenticated
  using (wwh_private.shares_trip(id));
drop policy if exists wwh_profiles_update on public.wwh_profiles;
create policy wwh_profiles_update on public.wwh_profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

drop policy if exists wwh_trips_read on public.wwh_trips;
create policy wwh_trips_read on public.wwh_trips for select to authenticated
  using (wwh_private.is_member(id));
drop policy if exists wwh_trips_update on public.wwh_trips;
create policy wwh_trips_update on public.wwh_trips for update to authenticated
  using (wwh_private.is_owner(id)) with check (wwh_private.is_owner(id));

drop policy if exists wwh_members_read on public.wwh_members;
create policy wwh_members_read on public.wwh_members for select to authenticated
  using (wwh_private.is_member(trip_id));

drop policy if exists wwh_media_read on public.wwh_media;
create policy wwh_media_read on public.wwh_media for select to authenticated
  using (wwh_private.is_member(trip_id));
drop policy if exists wwh_media_insert on public.wwh_media;
create policy wwh_media_insert on public.wwh_media for insert to authenticated
  with check (
    user_id = (select auth.uid()) and wwh_private.is_member(trip_id)
    and wwh_private.valid_own_path(storage_path)
    and exists (select 1 from storage.objects o where o.bucket_id = 'wwh-media' and o.name = storage_path)
  );
drop policy if exists wwh_media_update on public.wwh_media;
create policy wwh_media_update on public.wwh_media for update to authenticated
  using (user_id = (select auth.uid()) and wwh_private.is_member(trip_id))
  with check (user_id = (select auth.uid()) and wwh_private.is_member(trip_id));
drop policy if exists wwh_media_delete on public.wwh_media;
create policy wwh_media_delete on public.wwh_media for delete to authenticated
  using (user_id = (select auth.uid()) and wwh_private.is_member(trip_id));

drop policy if exists wwh_posts_read on public.wwh_posts;
create policy wwh_posts_read on public.wwh_posts for select to authenticated
  using (wwh_private.is_member(trip_id));
drop policy if exists wwh_posts_update on public.wwh_posts;
create policy wwh_posts_update on public.wwh_posts for update to authenticated
  using (user_id = (select auth.uid()) and wwh_private.is_member(trip_id))
  with check (user_id = (select auth.uid()) and wwh_private.is_member(trip_id));
drop policy if exists wwh_posts_delete on public.wwh_posts;
create policy wwh_posts_delete on public.wwh_posts for delete to authenticated
  using (user_id = (select auth.uid()) and wwh_private.is_member(trip_id));

drop policy if exists wwh_post_media_read on public.wwh_post_media;
create policy wwh_post_media_read on public.wwh_post_media for select to authenticated
  using (wwh_private.can_read_post(post_id));

drop policy if exists wwh_likes_read on public.wwh_likes;
create policy wwh_likes_read on public.wwh_likes for select to authenticated
  using (wwh_private.can_read_post(post_id));
drop policy if exists wwh_likes_insert on public.wwh_likes;
create policy wwh_likes_insert on public.wwh_likes for insert to authenticated
  with check (user_id = (select auth.uid()) and wwh_private.can_read_post(post_id));
drop policy if exists wwh_likes_delete on public.wwh_likes;
create policy wwh_likes_delete on public.wwh_likes for delete to authenticated
  using (user_id = (select auth.uid()) and wwh_private.can_read_post(post_id));

drop policy if exists wwh_comments_read on public.wwh_comments;
create policy wwh_comments_read on public.wwh_comments for select to authenticated
  using (wwh_private.can_read_post(post_id));
drop policy if exists wwh_comments_insert on public.wwh_comments;
create policy wwh_comments_insert on public.wwh_comments for insert to authenticated
  with check (user_id = (select auth.uid()) and wwh_private.can_read_post(post_id));
drop policy if exists wwh_comments_update on public.wwh_comments;
create policy wwh_comments_update on public.wwh_comments for update to authenticated
  using (user_id = (select auth.uid()) and wwh_private.can_read_post(post_id))
  with check (user_id = (select auth.uid()) and wwh_private.can_read_post(post_id));
drop policy if exists wwh_comments_delete on public.wwh_comments;
create policy wwh_comments_delete on public.wwh_comments for delete to authenticated
  using (user_id = (select auth.uid()) and wwh_private.can_read_post(post_id));

create or replace function public.wwh_create_trip(
  p_name text, p_description text default '', p_start_date date default null, p_end_date date default null
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_user uuid := auth.uid(); v_trip uuid;
begin
  if v_user is null then raise exception 'Sign in to create a trip.' using errcode = '42501'; end if;
  insert into public.wwh_trips(name, description, start_date, end_date, created_by)
  values (btrim(p_name), coalesce(p_description, ''), p_start_date, p_end_date, v_user)
  returning id into v_trip;
  insert into public.wwh_members(trip_id, user_id, role) values (v_trip, v_user, 'owner');
  return v_trip;
end;
$$;

create or replace function public.wwh_create_invite(p_trip_id uuid)
returns text language plpgsql security definer set search_path = ''
as $$
declare v_token text;
begin
  if not wwh_private.is_owner(p_trip_id) then
    raise exception 'Only the trip owner can create invitations.' using errcode = '42501';
  end if;
  -- Two independently generated UUIDs provide over 240 bits of random entropy.
  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into wwh_private.wwh_invites(token_hash, trip_id, created_by)
  values (sha256(convert_to(v_token, 'UTF8')), p_trip_id, auth.uid());
  return v_token;
end;
$$;

create or replace function public.wwh_join_trip(p_token text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_user uuid := auth.uid(); v_trip uuid;
begin
  if v_user is null then raise exception 'Sign in to join a trip.' using errcode = '42501'; end if;
  if p_token is null or p_token !~ '^[a-f0-9]{64}$' then
    raise exception 'This invitation is invalid or has expired.' using errcode = '22023';
  end if;
  -- Row lock serializes joining against concurrent revocation.
  select i.trip_id into v_trip from wwh_private.wwh_invites i
  where i.token_hash = sha256(convert_to(p_token, 'UTF8'))
    and i.revoked_at is null and i.expires_at > now()
  for update;
  if v_trip is null then
    raise exception 'This invitation is invalid or has expired.' using errcode = '22023';
  end if;
  insert into public.wwh_members(trip_id, user_id, role) values (v_trip, v_user, 'member')
    on conflict (trip_id, user_id) do nothing;
  return v_trip;
end;
$$;

create or replace function public.wwh_revoke_invites(p_trip_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not wwh_private.is_owner(p_trip_id) then
    raise exception 'Only the trip owner can revoke invitations.' using errcode = '42501';
  end if;
  update wwh_private.wwh_invites set revoked_at = now()
  where trip_id = p_trip_id and revoked_at is null;
end;
$$;

create or replace function public.wwh_remove_member(p_trip_id uuid, p_user_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not wwh_private.is_owner(p_trip_id) then
    raise exception 'Only the trip owner can remove members.' using errcode = '42501';
  end if;
  if exists (select 1 from public.wwh_members where trip_id = p_trip_id and user_id = p_user_id and role = 'owner') then
    raise exception 'The trip owner cannot be removed.' using errcode = '22023';
  end if;
  -- Lock/revoke invitations before deleting membership, matching the join RPC's
  -- invite-before-membership lock order. This prevents a concurrent join racing
  -- the removal and avoids an inverted-lock deadlock.
  update wwh_private.wwh_invites set revoked_at = now()
  where trip_id = p_trip_id and revoked_at is null;
  delete from public.wwh_members where trip_id = p_trip_id and user_id = p_user_id;
end;
$$;

create or replace function public.wwh_publish_post(
  p_trip_id uuid, p_body text default '', p_location text default '',
  p_taken_at timestamptz default now(), p_media_ids uuid[] default '{}'::uuid[]
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_user uuid := auth.uid(); v_post uuid; v_media uuid[] := coalesce(p_media_ids, '{}'::uuid[]);
begin
  if v_user is null or not wwh_private.is_member(p_trip_id) then
    raise exception 'Join this trip before posting.' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_body, ''))) = 0 and cardinality(v_media) = 0 then
    raise exception 'Write a caption or choose at least one photo or video.' using errcode = '22023';
  end if;
  if cardinality(v_media) > 20 then
    raise exception 'Choose no more than 20 files per post.' using errcode = '22023';
  end if;
  if exists (
    select 1 from unnest(v_media) selected(id)
    left join public.wwh_media m on m.id = selected.id
    where m.id is null or m.trip_id <> p_trip_id or m.user_id <> v_user
  ) then
    raise exception 'Attach only your own media from this trip.' using errcode = '42501';
  end if;
  insert into public.wwh_posts(trip_id, user_id, body, location, taken_at)
  values (p_trip_id, v_user, coalesce(p_body, ''), coalesce(p_location, ''), coalesce(p_taken_at, now()))
  returning id into v_post;
  insert into public.wwh_post_media(post_id, media_id, position)
  select v_post, selected.id, (selected.ordinality - 1)::integer
  from unnest(v_media) with ordinality selected(id, ordinality);
  return v_post;
end;
$$;

-- Every function gets an explicit caller boundary, including security-definer helpers.
revoke all on function wwh_private.is_member(uuid), wwh_private.is_owner(uuid),
  wwh_private.shares_trip(uuid), wwh_private.can_read_post(uuid), wwh_private.can_edit_post(uuid),
  wwh_private.can_read_path(text), wwh_private.valid_own_path(text),
  wwh_private.on_auth_user_created(), wwh_private.check_attachment()
  from public, anon, authenticated;
grant execute on function wwh_private.is_member(uuid), wwh_private.is_owner(uuid),
  wwh_private.shares_trip(uuid), wwh_private.can_read_post(uuid), wwh_private.can_edit_post(uuid),
  wwh_private.can_read_path(text), wwh_private.valid_own_path(text) to authenticated;
revoke all on function public.wwh_create_trip(text, text, date, date),
  public.wwh_create_invite(uuid), public.wwh_join_trip(text), public.wwh_revoke_invites(uuid),
  public.wwh_remove_member(uuid, uuid), public.wwh_publish_post(uuid, text, text, timestamptz, uuid[])
  from public, anon, authenticated;
grant execute on function public.wwh_create_trip(text, text, date, date),
  public.wwh_create_invite(uuid), public.wwh_join_trip(text), public.wwh_revoke_invites(uuid),
  public.wwh_remove_member(uuid, uuid), public.wwh_publish_post(uuid, text, text, timestamptz, uuid[])
  to authenticated;

-- Original files stay in a private bucket; clients use short-lived signed URLs.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('wwh-media', 'wwh-media', false, 52428800, array[
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/heic', 'image/heif',
  'video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v'
])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists wwh_storage_read on storage.objects;
create policy wwh_storage_read on storage.objects for select to authenticated
  using (bucket_id = 'wwh-media' and wwh_private.can_read_path(name));
drop policy if exists wwh_storage_insert on storage.objects;
create policy wwh_storage_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'wwh-media' and wwh_private.valid_own_path(name));
drop policy if exists wwh_storage_delete on storage.objects;
create policy wwh_storage_delete on storage.objects for delete to authenticated
  using (bucket_id = 'wwh-media' and wwh_private.valid_own_path(name));
-- There is deliberately no UPDATE/upsert policy: originals cannot be overwritten.
-- Restrictive guards also protect this bucket if another app has a broad
-- permissive Storage policy. Other buckets retain their existing behavior.
drop policy if exists wwh_storage_no_anon on storage.objects;
create policy wwh_storage_no_anon on storage.objects as restrictive for all to anon
  using (bucket_id <> 'wwh-media') with check (bucket_id <> 'wwh-media');
drop policy if exists wwh_storage_member_boundary on storage.objects;
create policy wwh_storage_member_boundary on storage.objects as restrictive for select to authenticated
  using (bucket_id <> 'wwh-media' or wwh_private.can_read_path(name));
drop policy if exists wwh_storage_insert_boundary on storage.objects;
create policy wwh_storage_insert_boundary on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'wwh-media' or wwh_private.valid_own_path(name));
drop policy if exists wwh_storage_delete_boundary on storage.objects;
create policy wwh_storage_delete_boundary on storage.objects as restrictive for delete to authenticated
  using (bucket_id <> 'wwh-media' or wwh_private.valid_own_path(name));
drop policy if exists wwh_storage_no_overwrite on storage.objects;
create policy wwh_storage_no_overwrite on storage.objects as restrictive for update to authenticated
  using (bucket_id <> 'wwh-media') with check (bucket_id <> 'wwh-media');
-- This migration does not alter policies belonging to other apps or buckets.

notify pgrst, 'reload schema';
commit;
