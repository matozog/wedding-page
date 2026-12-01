-- =============================================================================
-- Closed event - the shopping list is read only for everyone (members,
-- EDITOR, ADMIN, super admin); reopening restores editing; leaving the event
-- still releases assignments.
-- Run: npx supabase test db   (local stack, everything rolled back)
--
-- Actors: S = super admin (not a member), B = ADMIN, E = EDITOR,
-- G1 / G2 = anonymous guests.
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
  ('00000000-0000-0000-0000-0000000019a0', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'super19@example.com', false, '{"full_name":"Super"}'),
  ('00000000-0000-0000-0000-0000000019b0', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'para19@example.com', false, '{"full_name":"Para"}'),
  ('00000000-0000-0000-0000-0000000019e0', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'edytor19@example.com', false, '{"full_name":"Edytor"}'),
  ('00000000-0000-0000-0000-0000000019c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, true, '{"name":"Ala"}'),
  ('00000000-0000-0000-0000-0000000019c2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, true, '{"name":"Ola"}');
update public.profiles set is_platform_admin = true where id = '00000000-0000-0000-0000-0000000019a0';

\set S '''00000000-0000-0000-0000-0000000019a0'''
\set B '''00000000-0000-0000-0000-0000000019b0'''
\set E '''00000000-0000-0000-0000-0000000019e0'''
\set G1 '''00000000-0000-0000-0000-0000000019c1'''
\set G2 '''00000000-0000-0000-0000-0000000019c2'''

-- setup -------------------------------------------------------------------------------
select pg_temp.act_as(:S);
select public.create_event('Wesele', 'kod-zam19') as ev \gset

select pg_temp.act_as(:B);
select count(*) from public.join_event('kod-zam19') \g /dev/null
select pg_temp.act_as(:E);
select count(*) from public.join_event('kod-zam19') \g /dev/null
select pg_temp.act_as(:G1);
select count(*) from public.join_event('kod-zam19') \g /dev/null
select pg_temp.act_as(:G2);
select count(*) from public.join_event('kod-zam19') \g /dev/null
select pg_temp.act_as(:S);
select public.set_member_role(:'ev', :B, 'ADMIN');
select public.set_member_role(:'ev', :E, 'EDITOR');
select public.set_event_section_visibility(:'ev', 'shopping', true);

select pg_temp.act_as(:G1);
insert into public.event_shopping_items (event_id, name) values (:'ev', 'Ciasto'), (:'ev', 'Wino');
select pg_temp.act_as(:B);
insert into public.event_shopping_items (event_id, name) values (:'ev', 'Owoce');

select id as ciasto from public.event_shopping_items where name = 'Ciasto' \gset
select id as wino from public.event_shopping_items where name = 'Wino' \gset
select id as owoce from public.event_shopping_items where name = 'Owoce' \gset

select pg_temp.act_as(:G1);
select public.assign_shopping_item(:'ciasto');
select pg_temp.act_as(:G2);
select public.assign_shopping_item(:'wino');

-- close the event -------------------------------------------------------------------
select pg_temp.act_as(:B);
select lives_ok(format($$select public.set_event_closed(%L, true)$$, :'ev'), 'ADMIN closes the event');

-- reading still works
select pg_temp.act_as(:G1);
select is((select count(*)::int from public.event_shopping_items where event_id = :'ev'), 3, 'guest still reads the list');

-- guest (author)
select throws_ok(format($$insert into public.event_shopping_items (event_id, name) values (%L, 'Chleb')$$, :'ev'),
                 '42501', null, 'guest cannot add in a closed event');
update public.event_shopping_items set name = 'Sernik' where id = :'ciasto';
select pg_temp.act_as(:G1);
delete from public.event_shopping_items where id = :'ciasto';
select throws_ok(format($$select public.unassign_shopping_item(%L)$$, :'ciasto'), 'PT403', null, 'guest cannot drop their entry');
select throws_ok(format($$select public.assign_shopping_item(%L)$$, :'owoce'), 'PT403', null, 'guest cannot take an entry');

-- EDITOR, ADMIN, super admin
select pg_temp.act_as(:E);
select throws_ok(format($$insert into public.event_shopping_items (event_id, name) values (%L, 'Kwiaty')$$, :'ev'),
                 '42501', null, 'EDITOR cannot add in a closed event');
update public.event_shopping_items set name = 'Winogrona' where id = :'owoce';
select throws_ok(format($$select public.unassign_shopping_item(%L)$$, :'wino'), 'PT403', null, 'EDITOR cannot clear assignments');

select pg_temp.act_as(:B);
select throws_ok(format($$insert into public.event_shopping_items (event_id, name) values (%L, 'Kwiaty')$$, :'ev'),
                 '42501', null, 'ADMIN cannot add in a closed event');
update public.event_shopping_items set name = 'Winogrona' where id = :'owoce';
delete from public.event_shopping_items where id = :'wino';
select throws_ok(format($$select public.assign_shopping_item(%L)$$, :'owoce'), 'PT403', null, 'ADMIN cannot take an entry');

select pg_temp.act_as(:S);
select throws_ok(format($$insert into public.event_shopping_items (event_id, name) values (%L, 'Kwiaty')$$, :'ev'),
                 '42501', null, 'super admin cannot add in a closed event');
delete from public.event_shopping_items where id = :'owoce';

reset role;
select is((select count(*)::int from public.event_shopping_items where event_id = :'ev'), 3, 'nothing added or deleted');
select ok((select name = 'Ciasto' from public.event_shopping_items where id = :'ciasto'), 'author edit ignored');
select ok((select name = 'Owoce' from public.event_shopping_items where id = :'owoce'), 'organiser edits ignored');
select ok((select assigned_to = :G1 from public.event_shopping_items where id = :'ciasto'), 'assignments unchanged');

-- leaving still releases assignments ------------------------------------------------
select pg_temp.act_as(:G2);
select lives_ok(format($$select public.remove_member(%L, %L)$$, :'ev', :G2), 'guest leaves a closed event');
reset role;
select ok((select assigned_to is null from public.event_shopping_items where id = :'wino'),
          'their assignment is released in a closed event');

-- reopen -----------------------------------------------------------------------------
select pg_temp.act_as(:B);
select lives_ok(format($$select public.set_event_closed(%L, false)$$, :'ev'), 'ADMIN reopens the event');
select lives_ok(format($$insert into public.event_shopping_items (event_id, name) values (%L, 'Kwiaty')$$, :'ev'),
                'ADMIN adds again');
update public.event_shopping_items set name = 'Winogrona' where id = :'owoce';
select pg_temp.act_as(:G1);
select lives_ok(format($$insert into public.event_shopping_items (event_id, name) values (%L, 'Chleb')$$, :'ev'),
                'guest adds again');
select lives_ok(format($$select public.unassign_shopping_item(%L)$$, :'ciasto'), 'guest drops their entry again');
select lives_ok(format($$select public.assign_shopping_item(%L)$$, :'wino'), 'guest takes an entry again');
reset role;
select ok((select name = 'Winogrona' from public.event_shopping_items where id = :'owoce'), 'organiser edits work again');
select is((select count(*)::int from public.event_shopping_items where event_id = :'ev'), 5, 'new entries added');

select * from finish();
rollback;
