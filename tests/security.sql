-- WeWereHere authorization regression checks.
-- Run AFTER supabase/setup.sql in a disposable/staging Supabase project's SQL Editor.
-- Run as postgres. The entire script ends with ROLLBACK: fixture users, trips,
-- posts, Storage metadata and test-only policies are never persisted.
-- No real Storage objects are uploaded or deleted by this SQL test.
-- A failing assertion aborts the transaction. Run ROLLBACK if your editor stops early.
-- This script has not been executed against your project until you run it there.

begin;

-- Fail rather than overwrite anything should these test UUIDs already exist.
do $$ begin
  if exists (select 1 from auth.users where id in (
    '00000000-0000-4000-8000-000000000101'::uuid,
    '00000000-0000-4000-8000-000000000102'::uuid,
    '00000000-0000-4000-8000-000000000103'::uuid
  )) then raise exception 'Fixture IDs already exist; choose fresh test UUIDs.'; end if;
end $$;

insert into auth.users(id, aud, role, email, raw_user_meta_data, created_at, updated_at)
values
 ('00000000-0000-4000-8000-000000000101', 'authenticated', 'authenticated', 'wwh-test-owner@example.invalid', '{"display_name":"Test Owner"}', now(), now()),
 ('00000000-0000-4000-8000-000000000102', 'authenticated', 'authenticated', 'wwh-test-member@example.invalid', '{"display_name":"Test Member"}', now(), now()),
 ('00000000-0000-4000-8000-000000000103', 'authenticated', 'authenticated', 'wwh-test-outsider@example.invalid', '{"display_name":"Test Outsider"}', now(), now());

-- Even an unrelated over-permissive policy must not open this app's private bucket.
create policy wwh_test_overbroad_storage on storage.objects
  for all to anon, authenticated using (true) with check (true);

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000101', true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000101","role":"authenticated"}', true);
select set_config('wwh_test.trip_a', public.wwh_create_trip('Policy test A', '', '2026-01-01', '2026-01-03')::text, true);
select set_config('wwh_test.trip_b', public.wwh_create_trip('Policy test B', '', null, null)::text, true);
select set_config('wwh_test.invite', public.wwh_create_invite(current_setting('wwh_test.trip_a')::uuid), true);
select set_config('wwh_test.post_a', public.wwh_publish_post(current_setting('wwh_test.trip_a')::uuid, 'Owner post', '', now(), '{}')::text, true);
select set_config('wwh_test.path_a', current_setting('wwh_test.trip_a') || '/00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000201.jpg', true);

insert into storage.objects(bucket_id, name)
values ('wwh-media', current_setting('wwh_test.path_a'));
insert into public.wwh_media(id, trip_id, user_id, storage_path, filename, mime_type, size_bytes)
values ('00000000-0000-4000-8000-000000000201', current_setting('wwh_test.trip_a')::uuid,
 '00000000-0000-4000-8000-000000000101', current_setting('wwh_test.path_a'), 'test.jpg', 'image/jpeg', 100);

-- Owner can see the trip, but cannot reassign authorship/IDs or overwrite originals.
do $$ begin
  if (select count(*) from public.wwh_trips where id = current_setting('wwh_test.trip_a')::uuid) <> 1 then
    raise exception 'FAIL: owner cannot read their trip';
  end if;
  begin
    update public.wwh_posts set user_id = '00000000-0000-4000-8000-000000000102'
      where id = current_setting('wwh_test.post_a')::uuid;
    raise exception 'FAIL: author identity was mutable';
  exception when insufficient_privilege then null; end;
  begin
    update public.wwh_media set trip_id = current_setting('wwh_test.trip_b')::uuid
      where id = '00000000-0000-4000-8000-000000000201';
    raise exception 'FAIL: media trip identity was mutable';
  exception when insufficient_privilege then null; end;
  update storage.objects set name = name || 'x'
    where bucket_id = 'wwh-media' and name = current_setting('wwh_test.path_a');
  if found then raise exception 'FAIL: originals can be overwritten'; end if;
  begin
    perform public.wwh_publish_post(current_setting('wwh_test.trip_b')::uuid, '', '', now(),
      array['00000000-0000-4000-8000-000000000201'::uuid]);
    raise exception 'FAIL: cross-trip media attachment allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.wwh_publish_post(current_setting('wwh_test.trip_a')::uuid, '', '', now(), '{}');
    raise exception 'FAIL: empty post allowed';
  exception when invalid_parameter_value then null; end;
end $$;

-- An authenticated stranger cannot read private records or blobs, even with known IDs.
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000103', true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000103","role":"authenticated"}', true);
do $$ begin
  if exists (select 1 from public.wwh_trips where id = current_setting('wwh_test.trip_a')::uuid)
    or exists (select 1 from public.wwh_posts where id = current_setting('wwh_test.post_a')::uuid)
    or exists (select 1 from public.wwh_media where id = '00000000-0000-4000-8000-000000000201')
    or exists (select 1 from public.wwh_profiles where id = '00000000-0000-4000-8000-000000000101')
    or exists (select 1 from storage.objects where bucket_id = 'wwh-media' and name = current_setting('wwh_test.path_a'))
  then raise exception 'FAIL: stranger can read private group data'; end if;
  begin
    perform public.wwh_publish_post(current_setting('wwh_test.trip_a')::uuid, 'intrusion', '', now(), '{}');
    raise exception 'FAIL: stranger can post';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.wwh_members(trip_id, user_id, role) values
      (current_setting('wwh_test.trip_a')::uuid, '00000000-0000-4000-8000-000000000103', 'owner');
    raise exception 'FAIL: stranger can add themselves or become owner';
  exception when insufficient_privilege then null; end;
  begin
    insert into storage.objects(bucket_id, name) values ('wwh-media',
      current_setting('wwh_test.trip_a') || '/00000000-0000-4000-8000-000000000103/00000000-0000-4000-8000-000000000203.jpg');
    raise exception 'FAIL: stranger can upload to private trip';
  exception when insufficient_privilege then null; end;
  begin
    perform public.wwh_join_trip(repeat('0', 64));
    raise exception 'FAIL: invalid invitation accepted';
  exception when invalid_parameter_value then null; end;
end $$;

-- A valid invite grants group access, but not ownership of others' content.
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000102', true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000102","role":"authenticated"}', true);
select public.wwh_join_trip(current_setting('wwh_test.invite'));
-- The same invite is intentionally reusable until revoked/expired; rejoining is idempotent.
select public.wwh_join_trip(current_setting('wwh_test.invite'));
do $$ begin
  if (select count(*) from public.wwh_members where trip_id = current_setting('wwh_test.trip_a')::uuid) <> 2 then
    raise exception 'FAIL: valid invite did not add exactly one member';
  end if;
  if (select count(*) from public.wwh_media where id = '00000000-0000-4000-8000-000000000201') <> 1
    or (select count(*) from storage.objects where bucket_id = 'wwh-media' and name = current_setting('wwh_test.path_a')) <> 1 then
    raise exception 'FAIL: member cannot read shared photos';
  end if;
  if exists (select 1 from public.wwh_trips where id = current_setting('wwh_test.trip_b')::uuid) then
    raise exception 'FAIL: joining one trip opened another';
  end if;
  update public.wwh_posts set body = 'Hijacked' where id = current_setting('wwh_test.post_a')::uuid;
  if found then raise exception 'FAIL: member can edit another author post'; end if;
  delete from public.wwh_media where id = '00000000-0000-4000-8000-000000000201';
  if found then raise exception 'FAIL: member can delete another author photo'; end if;
  delete from storage.objects where bucket_id = 'wwh-media' and name = current_setting('wwh_test.path_a');
  if found then raise exception 'FAIL: member can delete another author original'; end if;
  begin
    perform public.wwh_create_invite(current_setting('wwh_test.trip_a')::uuid);
    raise exception 'FAIL: ordinary member can invite';
  exception when insufficient_privilege then null; end;
  begin
    perform public.wwh_publish_post(current_setting('wwh_test.trip_a')::uuid, '', '', now(),
      array['00000000-0000-4000-8000-000000000201'::uuid]);
    raise exception 'FAIL: member can attach another author original';
  exception when insufficient_privilege then null; end;
end $$;
insert into public.wwh_likes(post_id, user_id) values
  (current_setting('wwh_test.post_a')::uuid, '00000000-0000-4000-8000-000000000102');
insert into public.wwh_comments(post_id, user_id, body) values
  (current_setting('wwh_test.post_a')::uuid, '00000000-0000-4000-8000-000000000102', 'Hello group');
select set_config('wwh_test.member_post', public.wwh_publish_post(current_setting('wwh_test.trip_a')::uuid, 'Member story', '', now(), '{}')::text, true);

-- Removal takes away database/blob access and revokes old invite links.
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000101', true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000101","role":"authenticated"}', true);
select public.wwh_remove_member(current_setting('wwh_test.trip_a')::uuid, '00000000-0000-4000-8000-000000000102');
do $$ begin
  if not exists (select 1 from public.wwh_posts where id = current_setting('wwh_test.member_post')::uuid) then
    raise exception 'FAIL: removal deleted group history';
  end if;
  begin
    perform public.wwh_remove_member(current_setting('wwh_test.trip_a')::uuid, '00000000-0000-4000-8000-000000000101');
    raise exception 'FAIL: owner removed themselves';
  exception when invalid_parameter_value then null; end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000102', true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000102","role":"authenticated"}', true);
do $$ begin
  if exists (select 1 from public.wwh_posts where trip_id = current_setting('wwh_test.trip_a')::uuid)
    or exists (select 1 from storage.objects where bucket_id = 'wwh-media' and name = current_setting('wwh_test.path_a')) then
    raise exception 'FAIL: removed member retained access';
  end if;
  begin
    perform public.wwh_join_trip(current_setting('wwh_test.invite'));
    raise exception 'FAIL: removed member can rejoin using revoked invite';
  exception when invalid_parameter_value then null; end;
end $$;

-- Anonymous visitors have no table or RPC access and cannot see Storage metadata.
reset role;
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '{"role":"anon"}', true);
do $$ begin
  begin
    perform 1 from public.wwh_trips;
    raise exception 'FAIL: anon has application table privileges';
  exception when insufficient_privilege then null; end;
  begin
    perform public.wwh_join_trip(current_setting('wwh_test.invite'));
    raise exception 'FAIL: anon can execute invitation RPC';
  exception when insufficient_privilege then null; end;
  if exists (select 1 from storage.objects where bucket_id = 'wwh-media' and name = current_setting('wwh_test.path_a')) then
    raise exception 'FAIL: anon can read private storage';
  end if;
end $$;

reset role;
select 'PASS: anonymous isolation, membership boundaries, private storage, ownership, atomic posts, invitations and removal' as result;
rollback;
