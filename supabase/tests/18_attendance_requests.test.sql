-- =============================================================================
-- Attendance confirmation - requests, linking accounts to guests, unlinking,
-- withdrawing, leaving the event.
-- Run: npx supabase test db   (local stack, everything rolled back)
--
-- Actors: S = super admin (not a member), B = ADMIN, E = EDITOR,
-- G = anonymous guest, H = Google guest, O = member of another event.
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
  ('00000000-0000-0000-0000-0000000017a0', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'super@example.com', false, '{"full_name":"Super"}'),
  ('00000000-0000-0000-0000-0000000017b0', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'para@example.com', false, '{"full_name":"Para"}'),
  ('00000000-0000-0000-0000-0000000017e0', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'edytor@example.com', false, '{"full_name":"Edytor"}'),
  ('00000000-0000-0000-0000-0000000017c0', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, true, '{"name":"Ciocia Basia"}'),
  ('00000000-0000-0000-0000-0000000017c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'jan@example.com', false, '{"full_name":"Jan Kowalski"}'),
  ('00000000-0000-0000-0000-0000000017d0', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'obcy@example.com', false, '{"full_name":"Obcy"}');
update public.profiles set is_platform_admin = true where id = '00000000-0000-0000-0000-0000000017a0';

\set S '''00000000-0000-0000-0000-0000000017a0'''
\set B '''00000000-0000-0000-0000-0000000017b0'''
\set E '''00000000-0000-0000-0000-0000000017e0'''
\set G '''00000000-0000-0000-0000-0000000017c0'''
\set H '''00000000-0000-0000-0000-0000000017c1'''
\set O '''00000000-0000-0000-0000-0000000017d0'''

-- privileges ----------------------------------------------------------------------
select ok(not has_table_privilege('anon', 'public.attendance_requests', 'select'), 'anon cannot read requests');
select ok(not has_table_privilege('authenticated', 'public.attendance_requests', 'insert'), 'no direct INSERT on requests');
select ok(not has_table_privilege('authenticated', 'public.attendance_requests', 'update'), 'no direct UPDATE on requests');
select ok(not has_function_privilege('anon', 'public.request_attendance(uuid)', 'execute'), 'anon cannot request');
select ok(not has_function_privilege('anon', 'public.get_my_attendance(uuid)', 'execute'), 'anon cannot read own state');
select ok(not has_function_privilege('anon', 'public.list_attendance_requests(uuid)', 'execute'), 'anon cannot list');
select ok(not has_function_privilege('authenticated', 'public.guest_display_name(text, text, boolean)', 'execute'), 'name helper not exposed');
select ok(not has_function_privilege('authenticated', 'public.release_attendance_on_leave()', 'execute'), 'leave trigger not exposed');

-- setup ---------------------------------------------------------------------------
select pg_temp.act_as(:S);
select public.create_event('Wesele', 'kod-rsvp1') as ev \gset
select public.create_event('Inne', 'kod-rsvp2') as ev2 \gset

select pg_temp.act_as(:B);
select count(*) from public.join_event('kod-rsvp1') \g /dev/null
select pg_temp.act_as(:E);
select count(*) from public.join_event('kod-rsvp1') \g /dev/null
select pg_temp.act_as(:G);
select count(*) from public.join_event('kod-rsvp1') \g /dev/null
select pg_temp.act_as(:H);
select count(*) from public.join_event('kod-rsvp1') \g /dev/null
select pg_temp.act_as(:O);
select count(*) from public.join_event('kod-rsvp2') \g /dev/null
select pg_temp.act_as(:S);
select public.set_member_role(:'ev', :B, 'ADMIN');
select public.set_member_role(:'ev', :E, 'EDITOR');

-- section ---------------------------------------------------------------------------
select ok((select not is_visible from public.event_sections where event_id = :'ev' and section = 'attendance'),
          'attendance section hidden by default');
select ok((select (select position from public.event_sections where event_id = :'ev' and section = 'attendance') + 1
                = (select position from public.event_sections where event_id = :'ev' and section = 'blog')),
          'attendance section right before blog (blog right before location, 20_blog)');
select ok((select section = 'footer' from public.event_sections where event_id = :'ev' order by position desc limit 1),
          'footer still last');

select pg_temp.act_as(:G);
select throws_ok(format($$select public.request_attendance(%L)$$, :'ev'), 'PT403', null, 'no requests while the section is hidden');

select pg_temp.act_as(:B);
select public.set_event_section_visibility(:'ev', 'attendance', true);

-- guest list: household Kowalscy (Jan, Anna, Zosia) + Basia ------------------------
insert into public.guest_groups (event_id, name) values (:'ev', 'Kowalscy') returning id as grp \gset
insert into public.guests (event_id, group_id, first_name, last_name) values (:'ev', :'grp', 'Jan', 'Kowalski') returning id as jan \gset
insert into public.guests (event_id, group_id, first_name, last_name) values (:'ev', :'grp', 'Anna', 'Kowalska') returning id as anna \gset
insert into public.guests (event_id, group_id, first_name, last_name) values (:'ev', :'grp', 'Zosia', 'Kowalska') returning id as zosia \gset
insert into public.guests (event_id, first_name, last_name, notes) values (:'ev', 'Barbara', 'Nowak', 'tajne') returning id as basia \gset
select pg_temp.act_as(:S);
insert into public.guests (event_id, first_name) values (:'ev2', 'Ktoś') returning id as other_guest \gset
select pg_temp.act_as(:B);

-- linking without a request is refused (also by direct UPDATE)
select throws_ok(format($$update public.guests set user_id = %L where id = %L$$, :H, :'jan'), 'PT400', null,
                 'direct link without a request refused');

-- request -----------------------------------------------------------------------------
select pg_temp.act_as(:H);
select is((select status from public.get_my_attendance(:'ev')), 'NONE', 'no request yet');
select is(public.request_attendance(:'ev'), 'PENDING', 'Google guest sends a request');
select is((select status from public.get_my_attendance(:'ev')), 'PENDING', 'request pending');
select is(public.request_attendance(:'ev'), 'PENDING', 'second request is a no-op');
select is((select count(*)::int from public.attendance_requests), 1, 'guest sees only own request');

select pg_temp.act_as(:G);
select is(public.request_attendance(:'ev'), 'PENDING', 'anonymous guest sends a request');
select is((select count(*)::int from public.attendance_requests), 1, 'other guest sees only own request');
select throws_ok(format($$select * from public.list_attendance_requests(%L)$$, :'ev'), 'PT403', null, 'guest cannot list requests');
select throws_ok(format($$select public.assign_attendance(%L, %L, %L)$$, :'ev', :G, :'basia'), 'PT403', null,
                 'guest cannot assign themselves');
select is((select count(*)::int from public.guests), 0, 'guest still cannot read guests');

select pg_temp.act_as(:S);
select is(public.request_attendance(:'ev'), 'PENDING', 'super admin without membership can request');

select pg_temp.act_as(:O);
select throws_ok(format($$select public.request_attendance(%L)$$, :'ev'), 'PT404', null, 'non-member cannot request');
select throws_ok(format($$select * from public.get_my_attendance(%L)$$, :'ev'), 'PT404', null, 'non-member cannot read state');

-- EDITOR -------------------------------------------------------------------------------
select pg_temp.act_as(:E);
select is((select count(*)::int from public.list_attendance_requests(:'ev')), 3, 'EDITOR lists requests');
select throws_ok(format($$select public.assign_attendance(%L, %L, %L)$$, :'ev', :H, :'jan'), 'PT403', null, 'EDITOR cannot assign');
select throws_ok(format($$select public.dismiss_attendance_request(%L, %L)$$, :'ev', :G), 'PT403', null, 'EDITOR cannot dismiss');
select throws_ok(format($$update public.guests set user_id = %L where id = %L$$, :H, :'jan'), 'PT403', null,
                 'EDITOR cannot link by direct UPDATE despite a pending request');
select throws_ok(format($$insert into public.guests (event_id, first_name, user_id) values (%L, 'Nowy', %L)$$, :'ev', :G), 'PT403', null,
                 'EDITOR cannot insert a linked guest');
select lives_ok(format($$update public.guests set notes = 'stolik przy oknie' where id = %L$$, :'jan'),
                'EDITOR still edits other guest fields');

-- ADMIN assigns -----------------------------------------------------------------------
select pg_temp.act_as(:B);
select is((select display_name from public.list_attendance_requests(:'ev') where user_id = :S), 'Super',
          'ADMIN sees the name of the super admin');
select throws_ok(format($$select public.assign_attendance(%L, %L, %L)$$, :'ev', :H, :'other_guest'), 'PT404', null,
                 'guest of another event refused');
select throws_ok(format($$select public.assign_attendance(%L, %L, %L, %L::uuid[])$$, :'ev', :H, :'jan', array[:'basia']::text),
                 'PT400', null, 'household confirm limited to the same group');
select is((select user_id from public.guests where id = :'jan'), null, 'failed assignment changed nothing');
select lives_ok(format($$select public.assign_attendance(%L, %L, %L, %L::uuid[])$$, :'ev', :H, :'jan', array[:'anna']::text),
                'ADMIN links Jan and confirms Anna');
select ok((select user_id = :H and attendance = 'CONFIRMED' from public.guests where id = :'jan'), 'Jan linked and CONFIRMED');
select ok((select user_id is null and attendance = 'CONFIRMED' from public.guests where id = :'anna'), 'Anna CONFIRMED, not linked');
select ok((select attendance = 'UNKNOWN' from public.guests where id = :'zosia'), 'Zosia untouched');
select is((select state from public.list_attendance_requests(:'ev') where user_id = :H), 'LINKED', 'listed as linked');
select is((select guest_name from public.list_attendance_requests(:'ev') where user_id = :H), 'Jan Kowalski', 'with the guest name');

select throws_ok(format($$select public.assign_attendance(%L, %L, %L)$$, :'ev', :G, :'jan'), 'PT409', null,
                 'guest already linked to another account');
select throws_ok(format($$select public.assign_attendance(%L, %L, %L)$$, :'ev', :H, :'zosia'), 'PT409', null,
                 'account already linked to another guest');
select throws_ok(format($$select public.dismiss_attendance_request(%L, %L)$$, :'ev', :H), 'PT409', null,
                 'linked request cannot be dismissed');

select pg_temp.act_as(:H);
select results_eq(format($$select status, guest_name from public.get_my_attendance(%L)$$, :'ev'),
                  $$values ('CONFIRMED'::text, 'Jan Kowalski'::text)$$, 'guest sees the confirmation and the name');
select is(public.request_attendance(:'ev'), 'CONFIRMED', 'request after confirmation reports CONFIRMED');

-- unlink -------------------------------------------------------------------------------
select pg_temp.act_as(:E);
select throws_ok(format($$select public.unlink_guest_profile(%L)$$, :'jan'), 'PT403', null, 'EDITOR cannot unlink');
select throws_ok(format($$update public.guests set user_id = null where id = %L$$, :'jan'), 'PT403', null,
                 'EDITOR cannot unlink by direct UPDATE');
select pg_temp.act_as(:B);
select ok((select user_id = :H from public.guests where id = :'jan'), 'link survived the EDITOR attempts');
select lives_ok(format($$select public.unlink_guest_profile(%L)$$, :'jan'), 'ADMIN unlinks');
select ok((select user_id is null and attendance = 'CONFIRMED' from public.guests where id = :'jan'),
          'unlinked, attendance left as is');
select is((select state from public.list_attendance_requests(:'ev') where user_id = :H), 'PENDING', 'request pending again');
select lives_ok(format($$select public.assign_attendance(%L, %L, %L)$$, :'ev', :H, :'jan'), 'ADMIN links again');

-- withdraw -----------------------------------------------------------------------------
select pg_temp.act_as(:H);
select lives_ok(format($$select public.withdraw_my_attendance(%L)$$, :'ev'), 'guest withdraws the confirmation');
select is((select status from public.get_my_attendance(:'ev')), 'NONE', 'state back to NONE');
select pg_temp.act_as(:B);
select ok((select user_id is null and attendance = 'UNKNOWN' from public.guests where id = :'jan'),
          'Jan unlinked and back to UNKNOWN');
select is((select state from public.list_attendance_requests(:'ev') where user_id = :H), 'WITHDRAWN', 'ADMIN sees the withdrawal');
select throws_ok(format($$select public.assign_attendance(%L, %L, %L)$$, :'ev', :H, :'jan'), 'PT404', null,
                 'withdrawn request cannot be assigned');

-- withdrawal keeps a manual change of the ADMIN
select pg_temp.act_as(:H);
select is(public.request_attendance(:'ev'), 'PENDING', 'guest requests again after withdrawing');
select pg_temp.act_as(:B);
select public.assign_attendance(:'ev', :H, :'jan');
update public.guests set attendance = 'LIKELY' where id = :'jan';
select pg_temp.act_as(:H);
select public.withdraw_my_attendance(:'ev');
select pg_temp.act_as(:B);
select ok((select attendance = 'LIKELY' from public.guests where id = :'jan'), 'withdrawal does not overwrite a manual status');
select lives_ok(format($$select public.dismiss_attendance_request(%L, %L)$$, :'ev', :H), 'ADMIN dismisses the withdrawal');
select is((select count(*)::int from public.list_attendance_requests(:'ev') where user_id = :H), 0, 'withdrawal gone');

-- pending request withdrawn by the guest disappears
select pg_temp.act_as(:G);
select lives_ok(format($$select public.withdraw_my_attendance(%L)$$, :'ev'), 'guest withdraws a pending request');
select is((select status from public.get_my_attendance(:'ev')), 'NONE', 'pending request removed');
select pg_temp.act_as(:B);
select is((select count(*)::int from public.list_attendance_requests(:'ev') where user_id = :G), 0, 'nothing for the ADMIN to see');

-- reject -------------------------------------------------------------------------------
select pg_temp.act_as(:G);
select public.request_attendance(:'ev');
select pg_temp.act_as(:B);
select lives_ok(format($$select public.dismiss_attendance_request(%L, %L)$$, :'ev', :G), 'ADMIN rejects a request');
select pg_temp.act_as(:G);
select is((select status from public.get_my_attendance(:'ev')), 'NONE', 'guest can request again');

-- leaving the event --------------------------------------------------------------------
select public.request_attendance(:'ev');
select pg_temp.act_as(:B);
select public.assign_attendance(:'ev', :G, :'basia');
select pg_temp.act_as(:G);
select public.remove_member(:'ev', :G);
select pg_temp.act_as(:B);
select ok((select user_id is null from public.guests where id = :'basia'), 'leaving unlinks the guest');
select is((select count(*)::int from public.attendance_requests where user_id = :G), 0, 'leaving removes the request');

-- super admin confirmation -----------------------------------------------------------
select lives_ok(format($$select public.assign_attendance(%L, %L, %L)$$, :'ev', :S, :'zosia'), 'super admin linked to a guest');
select pg_temp.act_as(:S);
select is((select status from public.get_my_attendance(:'ev')), 'CONFIRMED', 'super admin sees the confirmation');

-- closed event -------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.set_event_closed(uuid, boolean)', 'execute'), 'anon cannot close events');
select ok(not has_function_privilege('authenticated', 'public.is_event_closed(uuid)', 'execute'), 'closed helper not exposed');
select pg_temp.act_as(:H);
select public.request_attendance(:'ev');
select pg_temp.act_as(:B);
select public.assign_attendance(:'ev', :H, :'jan');
select pg_temp.act_as(:E);
select throws_ok(format($$select public.set_event_closed(%L, true)$$, :'ev'), 'PT403', null, 'EDITOR cannot close the event');
select pg_temp.act_as(:G);
select throws_ok(format($$select public.set_event_closed(%L, true)$$, :'ev'), 'PT403', null, 'guest cannot close the event');
select pg_temp.act_as(:B);
select lives_ok(format($$select public.set_event_closed(%L, true)$$, :'ev'), 'ADMIN closes the event');
select ok((public.get_event_page(:'ev') -> 'event' ->> 'closed_at') is not null, 'get_event_page returns closed_at');
select pg_temp.act_as(:G);
select public.join_event('kod-rsvp1') \g /dev/null
select throws_ok(format($$select public.request_attendance(%L)$$, :'ev'), 'PT403', null, 'no requests in a closed event');
select pg_temp.act_as(:H);
select throws_ok(format($$select public.withdraw_my_attendance(%L)$$, :'ev'), 'PT403', null, 'no withdrawals in a closed event');
select is((select status from public.get_my_attendance(:'ev')), 'CONFIRMED', 'confirmation still visible');
select pg_temp.act_as(:B);
select lives_ok(format($$select public.unlink_guest_profile(%L)$$, :'jan'), 'ADMIN still manages links in a closed event');
select pg_temp.act_as(:S);
select lives_ok(format($$select public.set_event_closed(%L, false)$$, :'ev'), 'super admin reopens the event');
select ok((select closed_at is null from public.events where id = :'ev'), 'event open again');
select pg_temp.act_as(:G);
select is(public.request_attendance(:'ev'), 'PENDING', 'requests accepted again');

-- deleted account (FK set null runs as the table owner) ------------------------------
select pg_temp.act_as(:B);
select public.assign_attendance(:'ev', :G, :'basia');
reset role;
select lives_ok(format($$delete from auth.users where id = %L$$, :G), 'deleting a linked account still works');
select ok((select user_id is null from public.guests where id = :'basia'), 'deleted account unlinked from the guest');

-- no session ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
select throws_ok(format($$select public.request_attendance(%L)$$, :'ev'), '42501', null, 'anon cannot call request_attendance');

select * from finish();
rollback;
