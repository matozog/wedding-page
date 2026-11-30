-- =============================================================================
-- Import of the guest list (import_guests) and of a seating plan backup
-- (import_seating_plan).
-- Run: npx supabase test db   (local stack, everything rolled back)
--
-- Actors: A = platform admin (event ADMIN), E = EDITOR, G = guest,
-- O = outsider (member of another event only).
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

create function pg_temp.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

create function pg_temp.act_as_anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform set_config('role', 'anon', true);
end $$;

grant execute on function pg_temp.act_as(uuid), pg_temp.act_as_anon() to public;

insert into auth.users (id, instance_id, aud, role, email, is_anonymous, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000015a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin15@example.com', false, '{}'),
  ('00000000-0000-0000-0000-00000000015b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, true, '{"name":"Gość"}'),
  ('00000000-0000-0000-0000-00000000015c', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, true, '{"name":"Obcy"}'),
  ('00000000-0000-0000-0000-00000000015d', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, true, '{"name":"Edytor"}');
update public.profiles set is_platform_admin = true where id = '00000000-0000-0000-0000-00000000015a';

\set A '''00000000-0000-0000-0000-00000000015a'''
\set G '''00000000-0000-0000-0000-00000000015b'''
\set O '''00000000-0000-0000-0000-00000000015c'''
\set E '''00000000-0000-0000-0000-00000000015d'''

-- privileges ----------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.import_guests(uuid, jsonb, jsonb)', 'execute'), 'anon cannot import guests');
select ok(not has_function_privilege('anon', 'public.import_seating_plan(uuid, jsonb, jsonb, jsonb, jsonb)', 'execute'), 'anon cannot import seating');

-- setup -------------------------------------------------------------------------------
select pg_temp.act_as(:A);
select public.create_event('Wesele', 'imp151') as ev \gset
select public.create_event('Inne', 'imp152') as ev2 \gset

select pg_temp.act_as(:G);
select count(*) from public.join_event('imp151') \g /dev/null
select pg_temp.act_as(:E);
select count(*) from public.join_event('imp151') \g /dev/null
select pg_temp.act_as(:O);
select count(*) from public.join_event('imp152') \g /dev/null
select pg_temp.act_as(:A);
select public.set_member_role(:'ev', :E, 'EDITOR');

insert into public.guest_groups (event_id, name, address) values (:'ev', 'Kowalscy', 'Polna 1') returning id as grp \gset
insert into public.guests (event_id, group_id, first_name, last_name, phone) values (:'ev', :'grp', 'Jan', 'Kowalski', '600100200') returning id as g1 \gset
insert into public.guests (event_id, group_id, first_name) values (:'ev', :'grp', 'Ola') returning id as g2 \gset
insert into public.guests (event_id, is_plus_one) values (:'ev', true) returning id as g3 \gset
insert into public.guests (event_id, first_name) values (:'ev2', 'Obcy') returning id as gx \gset

-- import_guests: access -----------------------------------------------------------------
select pg_temp.act_as(:G);
select throws_ok(format($$select public.import_guests(%L, '[]', '[]')$$, :'ev'), 'PT403', null, 'guest cannot import');
select pg_temp.act_as(:O);
select throws_ok(format($$select public.import_guests(%L, '[]', '[]')$$, :'ev'), 'PT403', null, 'outsider cannot import');
select pg_temp.act_as_anon();
select throws_ok(format($$select public.import_guests(%L, '[]', '[]')$$, :'ev'), '42501', null, 'no session: no access');

-- import_guests: new group, new inviter, invitee, update ---------------------------------
select pg_temp.act_as(:A);
select public.import_guests(
  :'ev',
  '[{"key": "g1", "name": "Nowakowie"}]',
  format('[
    {"id": null, "key": "r2", "group_id": null, "group_key": "g1", "inviter_id": null, "inviter_key": null, "invited_jointly": false,
     "first_name": "Anna", "last_name": "Nowak", "attendance": "CONFIRMED", "age_group": "ADULT", "is_plus_one": false, "is_inviter": true,
     "phone": null, "email": "anna@example.com", "address": null, "needs_accommodation": false, "needs_transport": true, "notes": null},
    {"id": null, "key": "r3", "group_id": null, "group_key": "g1", "inviter_id": null, "inviter_key": "r2", "invited_jointly": false,
     "first_name": "Piotr", "last_name": "Nowak", "attendance": "LIKELY", "age_group": "CHILD", "is_plus_one": false, "is_inviter": false,
     "phone": null, "email": null, "address": null, "needs_accommodation": false, "needs_transport": false, "notes": null},
    {"id": "%1$s", "key": "%1$s", "group_id": "%2$s", "group_key": null, "inviter_id": null, "inviter_key": null, "invited_jointly": true,
     "first_name": "Jan", "last_name": "Kowalski", "attendance": "DECLINED", "age_group": "ADULT", "is_plus_one": false, "is_inviter": false,
     "phone": "600 100 300", "email": null, "address": null, "needs_accommodation": true, "needs_transport": false, "notes": "Bez glutenu"}
  ]', :'g1', :'grp')::jsonb
) as res \gset
select is(:'res'::jsonb, '{"created": 2, "updated": 1, "groups_created": 1}'::jsonb, 'import reports created / updated / groups');
select ok((select count(*) = 1 from public.guest_groups where event_id = :'ev' and name = 'Nowakowie'), 'new group created');
select ok((select g.invited_by_guest_id = a.id and g.age_group = 'CHILD'
           from public.guests g join public.guests a on a.first_name = 'Anna' and a.event_id = g.event_id
           where g.first_name = 'Piotr' and g.event_id = :'ev'), 'inviter from the same import resolved');
select ok((select phone = '600 100 300' and attendance = 'DECLINED' and invited_jointly and needs_accommodation
                  and notes = 'Bez glutenu' and group_id = :'grp'
           from public.guests where id = :'g1'), 'existing guest updated');
select ok((select first_name = 'Ola' from public.guests where id = :'g2'), 'guests outside the file untouched');

-- EDITOR may import too (RLS lets editors add / edit guests)
select pg_temp.act_as(:E);
select lives_ok(format($$select public.import_guests(%L, '[]', '[{"id": null, "key": "r1", "first_name": "Ewa", "attendance": "UNKNOWN", "age_group": "ADULT"}]')$$, :'ev'), 'editor imports');

-- import_guests: errors roll everything back ----------------------------------------------
select pg_temp.act_as(:A);
select throws_ok(
  format($$select public.import_guests(%L, '[{"key": "g1", "name": "Widmo"}]',
           '[{"id": "%s", "key": "x", "first_name": "Obcy", "attendance": "UNKNOWN", "age_group": "ADULT"}]')$$, :'ev', :'gx'),
  'PT404', null, 'guest of another event cannot be updated');
select ok((select count(*) = 0 from public.guest_groups where name = 'Widmo'), 'failed import rolled back');
select ok((select first_name = 'Obcy' from public.guests where id = :'gx'), 'other event guest untouched');
select throws_ok(
  format($$select public.import_guests(%L, '[]', '[{"id": null, "key": "r1", "first_name": "Zła", "email": "nie-email", "attendance": "UNKNOWN", "age_group": "ADULT"}]')$$, :'ev'),
  '23514', null, 'invalid e-mail rejected by constraint');
select throws_ok(
  format($$select public.import_guests(%L, '[]', '[{"id": null, "key": "r1", "first_name": "Zła", "attendance": "UNKNOWN", "age_group": "ADULT", "inviter_id": "%s"}]')$$, :'ev', :'g2'),
  'PT400', null, 'inviter must be marked as inviter');
select throws_ok(
  format($$select public.import_guests(%L, '[]', '[{"id": null, "key": "r1", "first_name": "Zła", "attendance": "UNKNOWN", "age_group": "ADULT", "group_key": "brak"}]')$$, :'ev'),
  '22023', null, 'unknown group key rejected');

-- import_seating_plan ----------------------------------------------------------------------
select public.save_seating_layout(
  :'ev', '{"width": 2000, "height": 1000}',
  '[{"id": null, "name": "Stary", "shape": "RECT", "capacity": 4, "x": 500, "y": 400, "rotation": 0, "seat_config": {}}]',
  '[]'
) \g /dev/null
select public.set_seating_published(:'ev', true);
select public.assign_seat(:'g2', (select id from public.seating_tables where event_id = :'ev'), 2);

select pg_temp.act_as(:G);
select throws_ok(format($$select public.import_seating_plan(%L, '{"width": 2000, "height": 1000}', '[]', '[]', '[]')$$, :'ev'),
  'PT403', null, 'guest cannot import a plan');

select pg_temp.act_as(:E);
select public.import_seating_plan(
  :'ev',
  '{"width": 2400, "height": 1400}',
  '[{"id": "a", "name": "Stół 1", "shape": "RECT", "capacity": 4, "x": 500, "y": 400, "rotation": 0, "seat_config": {"sides": "both"}},
    {"id": "b", "name": "Stół 2", "shape": "U", "capacity": 6, "x": 1200, "y": 400, "rotation": 90}]',
  '[{"label": "Parkiet", "x": 1200, "y": 1100, "width": 800, "height": 400, "rotation": 0}]',
  format('[{"table_id": "a", "seat_number": 1, "guest_id": "%s"},
           {"table_id": "a", "seat_number": 1, "guest_id": "%s"},
           {"table_id": "b", "seat_number": 2, "guest_id": "%s"},
           {"table_id": "b", "seat_number": 9, "guest_id": "%s"},
           {"table_id": "zz", "seat_number": 1, "guest_id": "%s"}]', :'g1', :'g2', :'gx', :'g3', :'g3')::jsonb
) as plan \gset
select is(:'plan'::jsonb, '{"seated": 1, "skipped": 4}'::jsonb, 'seats restored, invalid ones skipped');
select is((select string_agg(name, ',' order by name) from public.seating_tables where event_id = :'ev'), 'Stół 1,Stół 2', 'old tables replaced');
select ok((select width = 2400 and is_published from public.seating_rooms where event_id = :'ev'), 'room replaced, published flag kept');
select ok((select count(*) = 1 from public.seating_landmarks where event_id = :'ev'), 'landmarks replaced');
select ok((select t.name = 'Stół 1' and g.seat_number = 1 from public.guests g join public.seating_tables t on t.id = g.table_id where g.id = :'g1'), 'guest seated at the mapped table');
select ok((select table_id is null and seat_number is null from public.guests where id = :'g2'), 'previous seat freed');
reset role;
select ok((select table_id is null from public.guests where id = :'gx'), 'other event guest not seated');
select pg_temp.act_as(:E);

select throws_ok(
  format($$select public.import_seating_plan(%L, '{"width": 2000, "height": 1000}',
           '[{"id": "a", "name": "X", "shape": "RECT", "capacity": 4, "x": 1, "y": 1}, {"id": "a", "name": "Y", "shape": "RECT", "capacity": 4, "x": 1, "y": 1}]', '[]', '[]')$$, :'ev'),
  '22023', null, 'duplicate table keys rejected');
select is((select count(*)::int from public.seating_tables where event_id = :'ev'), 2, 'failed plan import rolled back');

reset role;
select * from finish();
rollback;
