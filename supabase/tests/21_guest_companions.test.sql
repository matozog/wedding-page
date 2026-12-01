-- =============================================================================
-- Companions - guests.companion_of_guest_id (pairs for the seating plan).
-- Run: npx supabase test db   (local stack, everything rolled back)
--
-- Actors: A = platform admin (event ADMIN), E = EDITOR, O = outsider.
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
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin@example.com', false, '{}'),
  ('00000000-0000-0000-0000-00000000000d', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, true, '{"name":"Edytor"}');
update public.profiles set is_platform_admin = true where id = '00000000-0000-0000-0000-00000000000a';

\set A '''00000000-0000-0000-0000-00000000000a'''
\set E '''00000000-0000-0000-0000-00000000000d'''

select pg_temp.act_as(:A);
select public.create_event('Wesele', 'abc123') as ev \gset
select public.create_event('Inne', 'xyz789') as ev2 \gset
select pg_temp.act_as(:E);
select count(*) from public.join_event('abc123') \g /dev/null
select pg_temp.act_as(:A);
select public.set_member_role(:'ev', :E, 'EDITOR');

select has_column('public', 'guests', 'companion_of_guest_id', 'companion column exists');

insert into public.guests (event_id, first_name) values (:'ev', 'Jan') returning id as jan \gset
insert into public.guests (event_id, first_name) values (:'ev', 'Ola') returning id as ola \gset
insert into public.guests (event_id, first_name) values (:'ev', 'Piotr') returning id as piotr \gset
insert into public.guests (event_id, first_name) values (:'ev2', 'Obcy') returning id as foreign_guest \gset

-- linking -------------------------------------------------------------------------------
insert into public.guests (event_id, is_plus_one, companion_of_guest_id) values (:'ev', true, :'jan') returning id as plus \gset
select ok((select companion_of_guest_id = :'jan' from public.guests where id = :'plus'), 'unnamed companion linked on insert');

select throws_ok(format($$update public.guests set companion_of_guest_id = id where id = %L$$, :'ola'), '23514', null, 'cannot accompany oneself');
select throws_ok(format($$insert into public.guests (event_id, first_name, companion_of_guest_id) values (%L, 'X', %L)$$, :'ev', :'foreign_guest'), '23503', null, 'guest from another event rejected');
select throws_ok(format($$update public.guests set companion_of_guest_id = %L where id = %L$$, :'jan', :'ola'), 'PT400', null, 'second companion of the same guest rejected');
select throws_ok(format($$update public.guests set companion_of_guest_id = %L where id = %L$$, :'plus', :'ola'), 'PT400', null, 'companion cannot have a companion');
select throws_ok(format($$update public.guests set companion_of_guest_id = %L where id = %L$$, :'piotr', :'jan'), 'PT400', null, 'guest with a companion cannot become a companion');

-- version -----------------------------------------------------------------------------------
-- now() is fixed inside the test transaction - start from an older version.
reset role;
set session_replication_role = replica;
update public.guests set details_updated_at = '2021-01-01T00:00:00Z' where id = :'ola';
set session_replication_role = origin;
select pg_temp.act_as(:A);
update public.guests set companion_of_guest_id = :'piotr' where id = :'ola';
select ok((select companion_of_guest_id = :'piotr' and details_updated_at > '2021-01-01T00:00:00Z' from public.guests where id = :'ola'),
  'linking raises the details version');

-- re-linking: moving a companion to another free guest
update public.guests set companion_of_guest_id = null where id = :'ola';
select lives_ok(format($$update public.guests set companion_of_guest_id = %L where id = %L$$, :'piotr', :'ola'), 'companion re-linked to a free guest');

-- EDITOR edits guests (seating) - the link too, with the same rules -----------------------------
select pg_temp.act_as(:E);
select ok((select companion_of_guest_id = :'jan' from public.guests where id = :'plus'), 'editor sees the link');
select throws_ok(format($$update public.guests set companion_of_guest_id = %L where id = %L$$, :'jan', :'ola'), 'PT400', null, 'editor bound by the pair rule');
update public.guests set companion_of_guest_id = null where id = :'plus';
update public.guests set companion_of_guest_id = :'jan' where id = :'plus';
select pg_temp.act_as(:A);
select ok((select companion_of_guest_id = :'jan' from public.guests where id = :'plus'), 'editor unlinks and links');

-- deleting the accompanied guest keeps the companion, without the link -----------------------
delete from public.guests where id = :'jan';
select ok((select companion_of_guest_id is null from public.guests where id = :'plus'), 'deleting the guest clears the link');
select ok(exists (select 1 from public.guests where id = :'plus'), 'companion stays on the list');

-- import_guests keeps links ---------------------------------------------------------------------
select details_updated_at as v_ola2 from public.guests where id = :'ola' \gset
select public.import_guests(:'ev', '[]'::jsonb, jsonb_build_array(jsonb_build_object(
  'id', :'ola', 'key', :'ola', 'expected_details_updated_at', :'v_ola2',
  'group_id', null, 'group_key', null, 'inviter_id', null, 'inviter_key', null, 'invited_jointly', false,
  'first_name', 'Ola', 'last_name', 'Nowak', 'attendance', 'UNKNOWN', 'age_group', 'ADULT',
  'is_plus_one', false, 'is_inviter', false, 'phone', null, 'email', null, 'address', null,
  'needs_accommodation', false, 'needs_transport', false, 'notes', null
))) \g /dev/null
select ok((select last_name = 'Nowak' and companion_of_guest_id = :'piotr' from public.guests where id = :'ola'), 'import keeps the link');
reset role;

select * from finish();
rollback;
