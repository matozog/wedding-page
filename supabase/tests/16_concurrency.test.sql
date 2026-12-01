-- =============================================================================
-- Concurrent edits: guests.details_updated_at, expected version in
-- import_guests, seating_rooms.layout_version in save_seating_layout.
-- Run: npx supabase test db   (local stack, everything rolled back)
--
-- Actors: A = platform admin (event ADMIN), E = EDITOR.
--
-- The whole test is one transaction, so now() never moves - "changed" is
-- checked by first setting an old value with triggers off (replica mode).
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

create function pg_temp.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

grant execute on function pg_temp.act_as(uuid) to public;

insert into auth.users (id, instance_id, aud, role, email, is_anonymous, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000016a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin16@example.com', false, '{}'),
  ('00000000-0000-0000-0000-00000000016d', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, true, '{"name":"Edytor"}');
update public.profiles set is_platform_admin = true where id = '00000000-0000-0000-0000-00000000016a';

\set A '''00000000-0000-0000-0000-00000000016a'''
\set E '''00000000-0000-0000-0000-00000000016d'''

-- setup -------------------------------------------------------------------------------
select pg_temp.act_as(:A);
select public.create_event('Wesele', 'conc161') as ev \gset
select pg_temp.act_as(:E);
select count(*) from public.join_event('conc161') \g /dev/null
select pg_temp.act_as(:A);
select public.set_member_role(:'ev', :E, 'EDITOR');

insert into public.guests (event_id, first_name, last_name) values (:'ev', 'Jan', 'Kowalski') returning id as g1 \gset
insert into public.guests (event_id, first_name, is_inviter) values (:'ev', 'Ola', true) returning id as g2 \gset
insert into public.guests (event_id, first_name, invited_by_guest_id) values (:'ev', 'Piotr', :'g2') returning id as g3 \gset

select ok((select details_updated_at = now() from public.guests where id = :'g1'), 'insert sets details_updated_at');

-- old value with triggers off
reset role;
set session_replication_role = replica;
update public.guests set details_updated_at = '2020-01-01T00:00:00Z' where event_id = :'ev';
set session_replication_role = origin;

-- details_updated_at -------------------------------------------------------------------
select pg_temp.act_as(:A);
select public.save_seating_layout(
  :'ev', '{"width": 2000, "height": 1200}',
  '[{"id": null, "name": "Stół 1", "shape": "RECT", "capacity": 8, "x": 100, "y": 100, "rotation": 0}]',
  '[]', false, 0
) as layout \gset
select (:'layout'::jsonb -> 'table_ids' ->> 0) as t1 \gset
select public.assign_seat(:'g1', :'t1', 1);
select is((select details_updated_at from public.guests where id = :'g1'), '2020-01-01T00:00:00Z'::timestamptz,
  'seating a guest does not change details_updated_at');

update public.guests set details_updated_at = '2030-01-01T00:00:00Z' where id = :'g1';
select is((select details_updated_at from public.guests where id = :'g1'), '2020-01-01T00:00:00Z'::timestamptz,
  'client cannot set details_updated_at');

with u as (
  update public.guests set notes = 'stale' where id = :'g1' and details_updated_at = '2019-01-01T00:00:00Z' returning id
)
select is((select count(*)::int from u), 0, 'save with a stale version updates nothing');

with u as (
  update public.guests set notes = 'fresh' where id = :'g1' and details_updated_at = '2020-01-01T00:00:00Z' returning id
)
select is((select count(*)::int from u), 1, 'save with the current version updates the row');
select ok((select details_updated_at = now() from public.guests where id = :'g1'), 'editing a field changes details_updated_at');

update public.guests set is_inviter = false where id = :'g2';
select ok((select invited_by_guest_id is null and details_updated_at = now() from public.guests where id = :'g3'),
  'released invitee gets a new details_updated_at');

select pg_temp.act_as(:E);
with u as (
  update public.guests set notes = 'editor' where id = :'g1' and details_updated_at = now() returning id
)
select is((select count(*)::int from u), 1, 'editor saves with the current version');

-- import_guests ----------------------------------------------------------------------
select pg_temp.act_as(:A);
select throws_ok(
  format($$select public.import_guests(%L, '[]', '[{"id": "%s", "key": "%s", "group_id": null, "group_key": null,
    "inviter_id": null, "inviter_key": null, "invited_jointly": false, "first_name": "Jan", "last_name": "Z pliku",
    "attendance": "UNKNOWN", "age_group": "ADULT", "is_plus_one": false, "is_inviter": false, "phone": null, "email": null,
    "address": null, "needs_accommodation": false, "needs_transport": false, "notes": null,
    "expected_details_updated_at": "2019-01-01T00:00:00Z"}]')$$, :'ev', :'g1', :'g1'),
  'PT409', null, 'import with a stale expected version fails');
select is((select last_name from public.guests where id = :'g1'), 'Kowalski', 'failed import changed nothing');

select lives_ok(
  format($$select public.import_guests(%L, '[]', '[{"id": "%s", "key": "%s", "group_id": null, "group_key": null,
    "inviter_id": null, "inviter_key": null, "invited_jointly": false, "first_name": "Jan", "last_name": "Z pliku",
    "attendance": "UNKNOWN", "age_group": "ADULT", "is_plus_one": false, "is_inviter": false, "phone": null, "email": null,
    "address": null, "needs_accommodation": false, "needs_transport": false, "notes": null,
    "expected_details_updated_at": "%s"}]')$$, :'ev', :'g1', :'g1',
    (select details_updated_at from public.guests where id = :'g1')),
  'import with the current expected version works');
select is((select last_name from public.guests where id = :'g1'), 'Z pliku', 'import updated the guest');

select lives_ok(
  format($$select public.import_guests(%L, '[]', '[{"id": "%s", "key": "%s", "group_id": null, "group_key": null,
    "inviter_id": null, "inviter_key": null, "invited_jointly": false, "first_name": "Jan", "last_name": "Bez wersji",
    "attendance": "UNKNOWN", "age_group": "ADULT", "is_plus_one": false, "is_inviter": false, "phone": null, "email": null,
    "address": null, "needs_accommodation": false, "needs_transport": false, "notes": null}]')$$, :'ev', :'g1', :'g1'),
  'import without an expected version is not checked');

-- An inviter loses the flag in an earlier row and its invitee is changed in a
-- later row: releasing the invitee (guests_release_invitees) gives it a new
-- version inside the import, which must not count as somebody else's change.
insert into public.guests (event_id, first_name, is_inviter) values (:'ev', 'Ewa', true) returning id as g4 \gset
insert into public.guests (event_id, first_name, invited_by_guest_id) values (:'ev', 'Adam', :'g4') returning id as g5 \gset
reset role;
set session_replication_role = replica;
update public.guests set details_updated_at = '2021-01-01T00:00:00Z' where id in (:'g4', :'g5');
set session_replication_role = origin;
select pg_temp.act_as(:A);

select lives_ok(
  format($$select public.import_guests(%L, '[]', '[
    {"id": "%s", "key": "%s", "group_id": null, "group_key": null,
     "inviter_id": null, "inviter_key": null, "invited_jointly": false, "first_name": "Ewa", "last_name": null,
     "attendance": "UNKNOWN", "age_group": "ADULT", "is_plus_one": false, "is_inviter": false, "phone": null, "email": null,
     "address": null, "needs_accommodation": false, "needs_transport": false, "notes": null,
     "expected_details_updated_at": "2021-01-01T00:00:00Z"},
    {"id": "%s", "key": "%s", "group_id": null, "group_key": null,
     "inviter_id": null, "inviter_key": null, "invited_jointly": true, "first_name": "Adam", "last_name": null,
     "attendance": "UNKNOWN", "age_group": "ADULT", "is_plus_one": false, "is_inviter": false, "phone": null, "email": null,
     "address": null, "needs_accommodation": false, "needs_transport": false, "notes": null,
     "expected_details_updated_at": "2021-01-01T00:00:00Z"}]')$$, :'ev', :'g4', :'g4', :'g5', :'g5'),
  'demoting an inviter and changing its invitee later in the file is not a conflict');
select ok((select not is_inviter from public.guests where id = :'g4'), 'import removed the inviter flag');
select ok((select invited_jointly and invited_by_guest_id is null from public.guests where id = :'g5'),
  'import gave the released invitee its value from the file');

-- layout_version ----------------------------------------------------------------------
select is((public.get_seating_plan(:'ev') ->> 'layout_version')::int, 1, 'first save sets version 1');
select is((:'layout'::jsonb ->> 'layout_version')::int, 1, 'save returns the new version');

select throws_ok(
  format($$select public.save_seating_layout(%L, '{"width": 2000, "height": 1200}', '[]', '[]', false, 0)$$, :'ev'),
  'PT409', null, 'save with a stale version fails');
select throws_ok(
  format($$select public.save_seating_layout(%L, '{"width": 2000, "height": 1200}', '[]', '[]', true, 0)$$, :'ev'),
  'PT409', null, 'dry run with a stale version fails too');
select is((select count(*)::int from public.seating_tables where event_id = :'ev'), 1, 'stale save deleted no table');

select public.set_seating_published(:'ev', true);
select is((public.get_seating_plan(:'ev') ->> 'layout_version')::int, 1, 'publishing does not change the version');

select pg_temp.act_as(:E);
select lives_ok(
  format($$select public.save_seating_layout(%L, '{"width": 2100, "height": 1200}',
    '[{"id": "%s", "name": "Stół 1", "shape": "RECT", "capacity": 8, "x": 150, "y": 100, "rotation": 0}]', '[]', false, 1)$$,
    :'ev', :'t1'),
  'editor saves with the current version');
select is((public.get_seating_plan(:'ev') ->> 'layout_version')::int, 2, 'save raises the version');

select lives_ok(
  format($$select public.save_seating_layout(%L, '{"width": 2100, "height": 1200}',
    '[{"id": "%s", "name": "Stół 1", "shape": "RECT", "capacity": 8, "x": 150, "y": 100, "rotation": 0}]', '[]', false)$$,
    :'ev', :'t1'),
  'save without an expected version is not checked');
select is((public.get_seating_plan(:'ev') ->> 'layout_version')::int, 3, 'unchecked save raises the version too');

select public.import_seating_plan(:'ev', '{"width": 2000, "height": 1200}', '[]', '[]', '[]');
select is((public.get_seating_plan(:'ev') ->> 'layout_version')::int, 4, 'plan import raises the version');

-- linked account (user_id) is not a "detail" -----------------------------------------
reset role;
set session_replication_role = replica;
update public.guests set details_updated_at = '2020-01-01T00:00:00Z' where id = :'g3';
set session_replication_role = origin;
-- a pending request - guests_check_user_link allows linking only through one
insert into public.attendance_requests (event_id, user_id) values (:'ev', :E);

select pg_temp.act_as(:A);
update public.guests set user_id = :E where id = :'g3';
select is((select details_updated_at from public.guests where id = :'g3'), '2020-01-01T00:00:00Z'::timestamptz,
  'linking an account does not change details_updated_at');

select public.unlink_guest_profile(:'g3');
select is((select details_updated_at from public.guests where id = :'g3'), '2020-01-01T00:00:00Z'::timestamptz,
  'unlinking an account does not change details_updated_at');

update public.guests set user_id = :E, notes = 'linked' where id = :'g3';
select ok((select details_updated_at = now() from public.guests where id = :'g3'),
  'a field changed together with the link still changes details_updated_at');

reset role;
select * from finish();
rollback;
