-- =============================================================================
-- assign_seats - seating a whole group at once (20261209100000_assign_seats).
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
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin@example.com', false, '{}'),
  ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, true, '{"name":"Gość"}'),
  ('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, true, '{"name":"Obcy"}'),
  ('00000000-0000-0000-0000-00000000000d', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, true, '{"name":"Edytor"}');
update public.profiles set is_platform_admin = true where id = '00000000-0000-0000-0000-00000000000a';

\set A '''00000000-0000-0000-0000-00000000000a'''
\set G '''00000000-0000-0000-0000-00000000000b'''
\set O '''00000000-0000-0000-0000-00000000000c'''
\set E '''00000000-0000-0000-0000-00000000000d'''

select pg_temp.act_as(:A);
select public.create_event('Wesele', 'abc123') as ev \gset
select public.create_event('Inne', 'xyz789') as ev2 \gset

select pg_temp.act_as(:G);
select count(*) from public.join_event('abc123') \g /dev/null
select pg_temp.act_as(:E);
select count(*) from public.join_event('abc123') \g /dev/null
select pg_temp.act_as(:O);
select count(*) from public.join_event('xyz789') \g /dev/null
select pg_temp.act_as(:A);
select public.set_member_role(:'ev', :E, 'EDITOR');

insert into public.guests (event_id, first_name) values (:'ev', 'Jan') returning id as g1 \gset
insert into public.guests (event_id, first_name) values (:'ev', 'Ola') returning id as g2 \gset
insert into public.guests (event_id, first_name) values (:'ev', 'Zosia') returning id as g3 \gset
insert into public.guests (event_id, first_name) values (:'ev', 'Sąsiad') returning id as g4 \gset
insert into public.guests (event_id, first_name) values (:'ev2', 'Obcy') returning id as gx \gset

select public.save_seating_layout(
  :'ev', '{"width": 2000, "height": 1200}',
  '[{"id": null, "name": "Stół 1", "shape": "RECT", "capacity": 4, "x": 500, "y": 400, "rotation": 0, "seat_config": {}},
    {"id": null, "name": "Stół 2", "shape": "RECT", "capacity": 4, "x": 1200, "y": 400, "rotation": 0, "seat_config": {}}]',
  '[]'
) as saved \gset
select (:'saved'::jsonb -> 'table_ids' ->> 0) as t1 \gset
select (:'saved'::jsonb -> 'table_ids' ->> 1) as t2 \gset
select public.save_seating_layout(
  :'ev2', '{"width": 2000, "height": 1200}',
  '[{"id": null, "name": "Stół X", "shape": "RECT", "capacity": 4, "x": 500, "y": 400, "rotation": 0, "seat_config": {}}]',
  '[]'
) as saved2 \gset
select (:'saved2'::jsonb -> 'table_ids' ->> 0) as tx \gset

-- EDITOR seats a group ------------------------------------------------------------
select pg_temp.act_as(:E);
select lives_ok(
  format($$select public.assign_seats(%L, %L)$$, :'ev',
    json_build_array(
      json_build_object('guest_id', :'g1', 'table_id', :'t1', 'seat_number', 1),
      json_build_object('guest_id', :'g2', 'table_id', :'t1', 'seat_number', 2),
      json_build_object('guest_id', :'g3', 'table_id', :'t1', 'seat_number', 3))),
  'editor seats a group at once');
select ok((select count(*) = 3 from public.guests where table_id = :'t1'), 'all three seated at table 1');
select ok((select seat_number = 2 from public.guests where id = :'g2'), 'seat numbers stored');

-- moving members (swap among themselves) works - old seats are freed first
select lives_ok(
  format($$select public.assign_seats(%L, %L)$$, :'ev',
    json_build_array(
      json_build_object('guest_id', :'g1', 'table_id', :'t1', 'seat_number', 2),
      json_build_object('guest_id', :'g2', 'table_id', :'t1', 'seat_number', 1))),
  'members of the list can swap seats');
select ok((select seat_number = 2 from public.guests where id = :'g1') and (select seat_number = 1 from public.guests where id = :'g2'),
  'swap stored');

-- seat taken by somebody outside the list: nothing changes
select public.assign_seat(:'g4', :'t2', 1);
select throws_ok(
  format($$select public.assign_seats(%L, %L)$$, :'ev',
    json_build_array(
      json_build_object('guest_id', :'g3', 'table_id', :'t2', 'seat_number', 2),
      json_build_object('guest_id', :'g1', 'table_id', :'t2', 'seat_number', 1))),
  'PT409', null, 'occupied seat rejects the whole call');
select ok((select table_id = :'t1' and seat_number = 3 from public.guests where id = :'g3'), 'nothing changed after rejection');

-- validation -----------------------------------------------------------------------
select throws_ok(
  format($$select public.assign_seats(%L, %L)$$, :'ev',
    json_build_array(json_build_object('guest_id', :'g3', 'table_id', :'t2', 'seat_number', 5))),
  '22023', null, 'seat above capacity rejected');
select throws_ok(
  format($$select public.assign_seats(%L, %L)$$, :'ev',
    json_build_array(
      json_build_object('guest_id', :'g3', 'table_id', :'t2', 'seat_number', 2),
      json_build_object('guest_id', :'g3', 'table_id', :'t2', 'seat_number', 3))),
  '22023', null, 'duplicate guest rejected');
select throws_ok(
  format($$select public.assign_seats(%L, %L)$$, :'ev',
    json_build_array(
      json_build_object('guest_id', :'g3', 'table_id', :'t2', 'seat_number', 2),
      json_build_object('guest_id', :'g1', 'table_id', :'t2', 'seat_number', 2))),
  '22023', null, 'duplicate seat rejected');
select throws_ok(format($$select public.assign_seats(%L, '[]')$$, :'ev'), '22023', null, 'empty list rejected');
select throws_ok(
  format($$select public.assign_seats(%L, %L)$$, :'ev',
    json_build_array(json_build_object('guest_id', :'g3', 'table_id', :'t2'))),
  '22023', null, 'missing seat number rejected');

-- other events -----------------------------------------------------------------------
select throws_ok(
  format($$select public.assign_seats(%L, %L)$$, :'ev',
    json_build_array(json_build_object('guest_id', :'gx', 'table_id', :'t2', 'seat_number', 2))),
  'PT404', null, 'guest of another event rejected');
select throws_ok(
  format($$select public.assign_seats(%L, %L)$$, :'ev',
    json_build_array(json_build_object('guest_id', :'g3', 'table_id', :'tx', 'seat_number', 2))),
  'PT404', null, 'table of another event rejected');
select throws_ok(
  format($$select public.assign_seats(%L, %L)$$, :'ev2',
    json_build_array(json_build_object('guest_id', :'gx', 'table_id', :'tx', 'seat_number', 1))),
  'PT403', null, 'editor of one event cannot seat in another');

-- roles ---------------------------------------------------------------------------------
select pg_temp.act_as(:G);
select throws_ok(
  format($$select public.assign_seats(%L, %L)$$, :'ev',
    json_build_array(json_build_object('guest_id', :'g4', 'table_id', :'t2', 'seat_number', 3))),
  'PT403', null, 'guest cannot seat guests');

select pg_temp.act_as(:O);
select throws_ok(
  format($$select public.assign_seats(%L, %L)$$, :'ev',
    json_build_array(json_build_object('guest_id', :'g4', 'table_id', :'t2', 'seat_number', 3))),
  'PT403', null, 'outsider cannot seat guests');

select pg_temp.act_as_anon();
select throws_ok(
  format($$select public.assign_seats(%L, %L)$$, :'ev',
    json_build_array(json_build_object('guest_id', :'g4', 'table_id', :'t2', 'seat_number', 3))),
  '42501', null, 'anon has no execute right');

select pg_temp.act_as(:A);
select lives_ok(
  format($$select public.assign_seats(%L, %L)$$, :'ev',
    json_build_array(json_build_object('guest_id', :'g4', 'table_id', :'t2', 'seat_number', 3))),
  'admin seats guests');

select * from finish();
rollback;
