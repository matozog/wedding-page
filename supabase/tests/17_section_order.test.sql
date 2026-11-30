-- =============================================================================
-- Page section order - event_sections.position, set_event_section_order,
-- get_event_page ordering.
-- Run: npx supabase test db   (local stack, everything rolled back)
--
-- Actors: S = super admin, B = ADMIN of the event, E = EDITOR, G = anonymous
-- guest, O = ADMIN of another event.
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
  ('00000000-0000-0000-0000-0000000016a0', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'super@example.com', false, '{"full_name":"Super"}'),
  ('00000000-0000-0000-0000-0000000016b0', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'para@example.com', false, '{"full_name":"Para"}'),
  ('00000000-0000-0000-0000-0000000016e0', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'edytor@example.com', false, '{"full_name":"Edytor"}'),
  ('00000000-0000-0000-0000-0000000016c0', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, true, '{"name":"Gość"}'),
  ('00000000-0000-0000-0000-0000000016d0', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'inny@example.com', false, '{"full_name":"Inny"}');
update public.profiles set is_platform_admin = true where id = '00000000-0000-0000-0000-0000000016a0';

\set S '''00000000-0000-0000-0000-0000000016a0'''
\set B '''00000000-0000-0000-0000-0000000016b0'''
\set E '''00000000-0000-0000-0000-0000000016e0'''
\set G '''00000000-0000-0000-0000-0000000016c0'''
\set O '''00000000-0000-0000-0000-0000000016d0'''

-- privileges ----------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.set_event_section_order(uuid, public.event_section[])', 'execute'),
          'anon cannot reorder sections');
select ok(not has_column_privilege('authenticated', 'public.event_sections', 'position', 'update'),
          'position not updatable directly');

-- setup ---------------------------------------------------------------------------
select pg_temp.act_as(:S);
select public.create_event('Wesele', 'kod-ord1') as ev \gset
select public.create_event('Inne', 'kod-ord2') as ev2 \gset

select pg_temp.act_as(:B);
select count(*) from public.join_event('kod-ord1') \g /dev/null
select pg_temp.act_as(:E);
select count(*) from public.join_event('kod-ord1') \g /dev/null
select pg_temp.act_as(:G);
select count(*) from public.join_event('kod-ord1') \g /dev/null
select pg_temp.act_as(:O);
select count(*) from public.join_event('kod-ord2') \g /dev/null
select pg_temp.act_as(:S);
select public.set_member_role(:'ev', :B, 'ADMIN');
select public.set_member_role(:'ev', :E, 'EDITOR');
select public.set_member_role(:'ev2', :O, 'ADMIN');

-- defaults ------------------------------------------------------------------------
create temp table section_order as
select array_agg(s.section order by s.position)::text[] as sections
from public.event_sections s
where s.event_id = :'ev'
  and s.section <> 'footer';
grant select on section_order to public;

select ok((select (select section from public.event_sections where event_id = :'ev' order by position desc limit 1) = 'footer'),
          'footer is last in a new event');
select ok((select position = 0 from public.event_sections where event_id = :'ev' and section = 'gallery'),
          'gallery first in a new event');
select ok((select (select position from public.event_sections where event_id = :'ev' and section = 'shopping')
                < (select position from public.event_sections where event_id = :'ev' and section = 'location')),
          'shopping before location in a new event');

-- reorder -------------------------------------------------------------------------
select pg_temp.act_as(:B);
-- move 'location' to the front, keep the rest
select lives_ok(format($$select public.set_event_section_order(%L, %L::public.event_section[])$$, :'ev',
  (select array_prepend('location', array_remove(sections, 'location'))::text from section_order)),
  'event ADMIN saves a new order');
select ok((select position = 0 from public.event_sections where event_id = :'ev' and section = 'location'),
          'location moved to the front');
select ok((select section = 'footer' from public.event_sections where event_id = :'ev'
           order by position desc limit 1), 'footer stays last');
select ok((select bool_and(position = rn - 1) from (
             select position, row_number() over (order by position) as rn
             from public.event_sections where event_id = :'ev') t),
          'positions stay contiguous from 0');
select ok((public.get_event_page(:'ev') -> 'sections' -> 0 ->> 'section') = 'location',
          'get_event_page returns sections in the saved order');
select ok((public.get_event_page(:'ev') -> 'sections' -> 0 ->> 'position') = '0',
          'get_event_page returns the position');

select pg_temp.act_as(:S);
select lives_ok(format($$select public.set_event_section_order(%L, %L::public.event_section[])$$, :'ev',
  (select sections::text from section_order)), 'super admin restores the order');
select ok((select position = 0 from public.event_sections where event_id = :'ev' and section = 'gallery'),
          'gallery first again');

-- validation ----------------------------------------------------------------------
select pg_temp.act_as(:B);
select throws_ok(format($$select public.set_event_section_order(%L, %L::public.event_section[])$$, :'ev',
  (select sections[1:3]::text from section_order)), 'PT400', null, 'incomplete list rejected');
select throws_ok(format($$select public.set_event_section_order(%L, %L::public.event_section[])$$, :'ev',
  (select array_append(sections[1:cardinality(sections) - 1], sections[1])::text from section_order)), 'PT400', null,
  'duplicate section rejected');
select throws_ok(format($$select public.set_event_section_order(%L, %L::public.event_section[])$$, :'ev',
  (select array_append(sections, 'footer')::text from section_order)), 'PT400', null, 'footer in the list rejected');
select throws_ok(format($$select public.set_event_section_order(%L, null)$$, :'ev'), 'PT400', null, 'null list rejected');
select throws_ok(format($$select public.set_event_section_order(%L, %L::public.event_section[])$$, :'ev',
  (select array_append(sections[1:cardinality(sections) - 1], null)::text from section_order)), 'PT400', null,
  'null entry rejected');

-- permissions ---------------------------------------------------------------------
select pg_temp.act_as(:E);
select throws_ok(format($$select public.set_event_section_order(%L, %L::public.event_section[])$$, :'ev',
  (select sections::text from section_order)), 'PT403', null, 'EDITOR cannot reorder');
select pg_temp.act_as(:G);
select throws_ok(format($$select public.set_event_section_order(%L, %L::public.event_section[])$$, :'ev',
  (select sections::text from section_order)), 'PT403', null, 'guest cannot reorder');
select pg_temp.act_as(:O);
select throws_ok(format($$select public.set_event_section_order(%L, %L::public.event_section[])$$, :'ev',
  (select sections::text from section_order)), 'PT403', null, 'ADMIN of another event cannot reorder');

select * from finish();
rollback;
