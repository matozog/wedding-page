-- =============================================================================
-- Preparation calendar - ADMIN-only entries, hours, expense link.
-- Run: npx supabase test db   (local stack, everything rolled back)
--
-- Actors: A = platform admin (event ADMIN), E = EDITOR, G = guest,
-- O = outsider, B = ADMIN of the event only (not platform admin).
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

create function pg_temp.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

create function pg_temp.expect_error(p_sql text, p_label text) returns text language plpgsql as $$
begin
  execute p_sql;
  return ok(false, p_label || ' (no error raised)');
exception
  when others then
    return ok(true, p_label || ' [' || sqlstate || ']');
end $$;

grant execute on function pg_temp.act_as(uuid), pg_temp.expect_error(text, text) to public;

insert into auth.users (id, instance_id, aud, role, email, is_anonymous, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin@example.com', false, '{}'),
  ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, true, '{"name":"Gość"}'),
  ('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, true, '{"name":"Obcy"}'),
  ('00000000-0000-0000-0000-00000000000d', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, true, '{"name":"Edytor"}'),
  ('00000000-0000-0000-0000-00000000000e', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, true, '{"name":"Admin wydarzenia"}');
update public.profiles set is_platform_admin = true where id = '00000000-0000-0000-0000-00000000000a';

\set A '''00000000-0000-0000-0000-00000000000a'''
\set G '''00000000-0000-0000-0000-00000000000b'''
\set O '''00000000-0000-0000-0000-00000000000c'''
\set E '''00000000-0000-0000-0000-00000000000d'''
\set B '''00000000-0000-0000-0000-00000000000e'''

select pg_temp.act_as(:A);
select public.create_event('Wesele', 'abc123') as ev \gset
select public.create_event('Inne', 'xyz789') as ev2 \gset
insert into public.expenses (event_id, title, total_amount) values (:'ev2', 'Obcy wydatek', 100) returning id as exp2 \gset

select pg_temp.act_as(:G);
select count(*) from public.join_event('abc123') \g /dev/null
select pg_temp.act_as(:E);
select count(*) from public.join_event('abc123') \g /dev/null
select pg_temp.act_as(:B);
select count(*) from public.join_event('abc123') \g /dev/null
select pg_temp.act_as(:A);
select public.set_member_role(:'ev', :E, 'EDITOR');
select public.set_member_role(:'ev', :B, 'ADMIN');

-- ADMIN (event-only admin) ------------------------------------------------------
select pg_temp.act_as(:B);
insert into public.expenses (event_id, title, total_amount) values (:'ev', 'Obrączki', 4000) returning id as exp \gset
insert into public.calendar_entries (event_id, title, entry_date, start_time, end_time, location, expense_id)
  values (:'ev', 'Zakup obrączek', '2027-03-10', '14:00', '15:30', 'Jubiler', :'exp') returning id as entry \gset
insert into public.calendar_entries (event_id, title, entry_date) values (:'ev', 'Sesja narzeczeńska', '2027-04-02') returning id as entry2 \gset
select ok((select done = false and created_by = :B from public.calendar_entries where id = :'entry'), 'event admin adds entries, done defaults to false');

update public.calendar_entries set done = true where id = :'entry';
select ok((select done from public.calendar_entries where id = :'entry'), 'admin marks entry done');

select throws_ok(format($$insert into public.calendar_entries (event_id, title, entry_date) values (%L, '  ', '2027-01-01')$$, :'ev'), '23514', null, 'blank title rejected');
select throws_ok(format($$insert into public.calendar_entries (event_id, title) values (%L, 'x')$$, :'ev'), '23502', null, 'entry without date rejected');
select throws_ok(format($$insert into public.calendar_entries (event_id, title, entry_date, end_time) values (%L, 'x', '2027-01-01', '10:00')$$, :'ev'), '23514', null, 'end time without start time rejected');
select throws_ok(format($$insert into public.calendar_entries (event_id, title, entry_date, start_time, end_time) values (%L, 'x', '2027-01-01', '10:00', '09:00')$$, :'ev'), '23514', null, 'end before start rejected');
select throws_ok(format($$insert into public.calendar_entries (event_id, title, entry_date, description) values (%L, 'x', '2027-01-01', %L)$$, :'ev', repeat('a', 2001)), '23514', null, 'description over 2000 chars rejected');
select throws_ok(format($$insert into public.calendar_entries (event_id, title, entry_date, location) values (%L, 'x', '2027-01-01', %L)$$, :'ev', repeat('a', 201)), '23514', null, 'location over 200 chars rejected');
select pg_temp.expect_error(format($$insert into public.calendar_entries (event_id, title, entry_date) values (%L, 'x', '2027-01-01')$$, :'ev2'), 'event admin cannot add entry to another event');

select pg_temp.act_as(:A);
select throws_ok(format($$insert into public.calendar_entries (event_id, title, entry_date, expense_id) values (%L, 'x', '2027-01-01', %L)$$, :'ev', :'exp2'), '23503', null, 'entry cannot link another event''s expense');

-- EDITOR / GUEST / OUTSIDER -------------------------------------------------------
select pg_temp.act_as(:E);
select ok((select count(*) = 0 from public.calendar_entries), 'editor sees no entries');
update public.calendar_entries set title = 'zmiana' where id = :'entry2';
delete from public.calendar_entries where id = :'entry2';
select pg_temp.expect_error(format($$insert into public.calendar_entries (event_id, title, entry_date) values (%L, 'x', '2027-01-01')$$, :'ev'), 'editor cannot add entries');

select pg_temp.act_as(:G);
select ok((select count(*) = 0 from public.calendar_entries), 'guest sees no entries');
update public.calendar_entries set title = 'zmiana' where id = :'entry2';
select pg_temp.expect_error(format($$insert into public.calendar_entries (event_id, title, entry_date) values (%L, 'x', '2027-01-01')$$, :'ev'), 'guest cannot add entries');

select pg_temp.act_as(:O);
select ok((select count(*) = 0 from public.calendar_entries), 'outsider sees no entries');
delete from public.calendar_entries where id = :'entry2';

-- no session (anon) ----------------------------------------------------------------
reset role;
select set_config('request.jwt.claims', '', true);
set local role anon;
select pg_temp.expect_error('select count(*) from public.calendar_entries', 'anon cannot read entries');
reset role;

-- results of the forbidden attempts --------------------------------------------------
select pg_temp.act_as(:A);
select ok((select title = 'Sesja narzeczeńska' from public.calendar_entries where id = :'entry2'), 'editor / guest / outsider could not change or delete the entry');

delete from public.expenses where id = :'exp';
select ok((select expense_id is null from public.calendar_entries where id = :'entry'), 'deleting expense keeps the entry without link');
reset role;

select * from finish();
rollback;
