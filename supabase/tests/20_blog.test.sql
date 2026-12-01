-- =============================================================================
-- Blog - threads, comments and reactions: access, deleting a thread with and
-- without other people's comments, reactions, hidden section, closed event,
-- limits on texts.
-- Run: npx supabase test db   (local stack, everything rolled back)
--
-- Actors: S = super admin (not a member), B = ADMIN, E = EDITOR,
-- G1 / G2 = anonymous guests, Z = Google account outside the event,
-- anon = no session.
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
  ('00000000-0000-0000-0000-0000000020a0', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'super20@example.com', false, '{"full_name":"Super"}'),
  ('00000000-0000-0000-0000-0000000020b0', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'para20@example.com', false, '{"full_name":"Para"}'),
  ('00000000-0000-0000-0000-0000000020e0', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'edytor20@example.com', false, '{"full_name":"Edytor"}'),
  ('00000000-0000-0000-0000-0000000020c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, true, '{"name":"Ala"}'),
  ('00000000-0000-0000-0000-0000000020c2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, true, '{"name":"Ola"}'),
  ('00000000-0000-0000-0000-0000000020f0', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'obcy20@example.com', false, '{"full_name":"Obcy"}');
update public.profiles set is_platform_admin = true where id = '00000000-0000-0000-0000-0000000020a0';

\set S '''00000000-0000-0000-0000-0000000020a0'''
\set B '''00000000-0000-0000-0000-0000000020b0'''
\set E '''00000000-0000-0000-0000-0000000020e0'''
\set G1 '''00000000-0000-0000-0000-0000000020c1'''
\set G2 '''00000000-0000-0000-0000-0000000020c2'''
\set Z '''00000000-0000-0000-0000-0000000020f0'''

-- privileges ------------------------------------------------------------------------
select ok(not has_table_privilege('anon', 'public.event_blog_threads', 'select'), 'anon cannot read threads');
select ok(not has_table_privilege('anon', 'public.event_blog_comments', 'select'), 'anon cannot read comments');
select ok(not has_table_privilege('anon', 'public.event_blog_reactions', 'select'), 'anon cannot read reactions');
select ok(not has_function_privilege('anon', 'public.get_blog_threads(uuid, timestamptz, uuid, integer)', 'execute'), 'anon cannot list threads');
select ok(not has_function_privilege('anon', 'public.delete_blog_thread(uuid)', 'execute'), 'anon cannot delete threads');
select ok(not has_function_privilege('anon', 'public.toggle_blog_reaction(uuid, uuid, public.blog_reaction)', 'execute'), 'anon cannot react');
select ok(not has_table_privilege('authenticated', 'public.event_blog_threads', 'delete'), 'threads have no direct DELETE');
select ok(not has_column_privilege('authenticated', 'public.event_blog_threads', 'deleted_at', 'update'), 'deleted_at not writable');
select ok(not has_column_privilege('authenticated', 'public.event_blog_threads', 'created_by', 'insert'), 'author not writable');
select ok(not has_column_privilege('authenticated', 'public.event_blog_comments', 'event_id', 'insert'), 'comment event_id not writable');

-- setup -------------------------------------------------------------------------------
select pg_temp.act_as(:S);
select public.create_event('Wesele', 'kod-blog20') as ev \gset

select pg_temp.act_as(:B);
select count(*) from public.join_event('kod-blog20') \g /dev/null
select pg_temp.act_as(:E);
select count(*) from public.join_event('kod-blog20') \g /dev/null
select pg_temp.act_as(:G1);
select count(*) from public.join_event('kod-blog20') \g /dev/null
select pg_temp.act_as(:G2);
select count(*) from public.join_event('kod-blog20') \g /dev/null
select pg_temp.act_as(:S);
select public.set_member_role(:'ev', :B, 'ADMIN');
select public.set_member_role(:'ev', :E, 'EDITOR');

reset role;
select ok((select not s.is_visible from public.event_sections s where s.event_id = :'ev' and s.section = 'blog'),
          'new event has the blog section, hidden');
select ok((select b.position + 1 = l.position
           from public.event_sections b
           join public.event_sections l on l.event_id = b.event_id and l.section = 'location'
           where b.event_id = :'ev' and b.section = 'blog'),
          'blog section right before "Dojazd"');

-- hidden section ------------------------------------------------------------------
select pg_temp.act_as(:G1);
select throws_ok(format($$insert into public.event_blog_threads (event_id, title, body) values (%L, 'Hej', 'Treść')$$, :'ev'),
                 '42501', null, 'guest cannot write while the section is hidden');
select pg_temp.act_as(:E);
select lives_ok(format($$insert into public.event_blog_threads (event_id, title, body) values (%L, 'Powitanie', 'Witajcie!')$$, :'ev'),
                'EDITOR prepares a thread while hidden');
select pg_temp.act_as(:B);
select public.set_event_section_visibility(:'ev', 'blog', true);

-- the test is one transaction (now() does not move) - the first thread is
-- older, so the order and "edited" are visible
reset role;
update public.event_blog_threads set created_at = created_at - interval '1 day', updated_at = updated_at - interval '1 day'
where event_id = :'ev';

-- threads -----------------------------------------------------------------------------
select pg_temp.act_as(:G1);
select lives_ok(format($$insert into public.event_blog_threads (event_id, title, body) values (%L, '  Nocleg  ', E'Kto śpi w hotelu?\n')$$, :'ev'),
                'guest adds a thread');
select throws_ok(format($$insert into public.event_blog_threads (event_id, title, body) values (%L, '   ', 'x')$$, :'ev'),
                 '23514', null, 'empty title rejected');
select throws_ok(format($$insert into public.event_blog_threads (event_id, title, body) values (%L, 'x', repeat('a', 5001))$$, :'ev'),
                 '23514', null, 'too long body rejected');
reset role;
select id as nocleg from public.event_blog_threads where title = 'Nocleg' \gset
select id as powitanie from public.event_blog_threads where title = 'Powitanie' \gset
select ok((select body = 'Kto śpi w hotelu?' and created_by = :G1 and updated_at = created_at
           from public.event_blog_threads where id = :'nocleg'), 'texts trimmed, author = caller, not edited');
update public.event_blog_threads set created_at = created_at - interval '1 hour', updated_at = updated_at - interval '1 hour'
where id = :'nocleg';

-- outsider and reading
select pg_temp.act_as(:Z);
select is((select count(*)::int from public.event_blog_threads where event_id = :'ev'), 0, 'outsider reads no threads');
select is(public.get_blog_threads(:'ev'), '[]'::jsonb, 'outsider gets an empty feed');
select throws_ok(format($$insert into public.event_blog_threads (event_id, title, body) values (%L, 'x', 'y')$$, :'ev'),
                 '42501', null, 'outsider cannot add a thread');
select throws_ok(format($$select public.delete_blog_thread(%L)$$, :'nocleg'), 'PT404', null, 'outsider cannot delete');

select pg_temp.act_as(:G2);
select is(jsonb_array_length(public.get_blog_threads(:'ev')), 2, 'member sees both threads');
select is(public.get_blog_threads(:'ev') -> 0 ->> 'title', 'Nocleg', 'newest first');
select is(public.get_blog_threads(:'ev') -> 0 ->> 'author_name', 'Ala', 'author name in the feed');
select is(jsonb_array_length(public.get_blog_threads(:'ev', now() + interval '1 hour', null, 1)), 1, 'page size respected');

-- edit: only the author
update public.event_blog_threads set title = 'Przejęte' where id = :'nocleg';
select pg_temp.act_as(:B);
update public.event_blog_threads set title = 'Przejęte' where id = :'nocleg';
reset role;
select ok((select title = 'Nocleg' from public.event_blog_threads where id = :'nocleg'), 'other people cannot edit a thread');

select pg_temp.act_as(:G1);
update public.event_blog_threads set body = 'Kto śpi w hotelu? Pytam o sobotę.' where id = :'nocleg';
reset role;
select ok((select body like '%sobotę%' and updated_at > created_at from public.event_blog_threads where id = :'nocleg'),
          'author edits, updated_at moves');

-- comments ----------------------------------------------------------------------------
select pg_temp.act_as(:G2);
select lives_ok(format($$insert into public.event_blog_comments (thread_id, body) values (%L, 'Ja!')$$, :'nocleg'), 'guest comments');
select pg_temp.act_as(:G1);
select lives_ok(format($$insert into public.event_blog_comments (thread_id, body) values (%L, 'Super')$$, :'nocleg'), 'author comments own thread');
reset role;
select id as c_ola from public.event_blog_comments where body = 'Ja!' \gset
select id as c_ala from public.event_blog_comments where body = 'Super' \gset
-- both comments share now() of this transaction - make 'Ja!' clearly older,
-- otherwise "oldest first" falls back to the random id order
update public.event_blog_comments set created_at = created_at - interval '1 minute', updated_at = updated_at - interval '1 minute'
where id = :'c_ola';
select ok((select event_id = :'ev' from public.event_blog_comments where id = :'c_ola'), 'comment event_id from its thread');

select pg_temp.act_as(:G1);
update public.event_blog_comments set body = 'Zmienione' where id = :'c_ola';
reset role;
select ok((select body = 'Ja!' from public.event_blog_comments where id = :'c_ola'), 'other people cannot edit a comment');

select pg_temp.act_as(:G2);
update public.event_blog_comments set body = 'Ja też!' where id = :'c_ola';
select is(jsonb_array_length(public.get_blog_comments(:'nocleg')), 2, 'member reads comments');
select is(public.get_blog_comments(:'nocleg') -> 0 ->> 'body', 'Ja też!', 'author edits own comment, oldest first');
select is((public.get_blog_threads(:'ev') -> 0 ->> 'comment_count')::int, 2, 'comment count in the feed');

-- reactions ---------------------------------------------------------------------------
select pg_temp.act_as(:G2);
select is(public.toggle_blog_reaction(:'nocleg', null, 'heart') ->> 'heart', '1', 'heart added');
select is(public.toggle_blog_reaction(:'nocleg', null, 'up') -> 'mine', '["heart", "up"]'::jsonb, 'up next to heart');
select is(public.toggle_blog_reaction(:'nocleg', null, 'down') ->> 'up', '0', 'down replaces up');
select is(public.toggle_blog_reaction(:'nocleg', null, 'down') -> 'mine', '["heart"]'::jsonb, 'second click takes down back');
select is(public.toggle_blog_reaction(null, :'c_ala', 'up') ->> 'up', '1', 'reaction on a comment');
select throws_ok($$select public.toggle_blog_reaction(null, null, 'up')$$, 'PT400', null, 'reaction needs a target');
select throws_ok(format($$insert into public.event_blog_reactions (thread_id, kind) values (%L, 'heart')$$, :'nocleg'),
                 '23505', null, 'one heart per person');
select pg_temp.act_as(:G1);
delete from public.event_blog_reactions where thread_id = :'nocleg';
select is((public.get_blog_threads(:'ev') -> 0 -> 'reactions' ->> 'heart')::int, 1, 'cannot remove other people''s reactions');
select pg_temp.act_as(:Z);
select throws_ok(format($$select public.toggle_blog_reaction(%L, null, 'heart')$$, :'nocleg'), 'PT404', null, 'outsider cannot react');

-- deleting a thread -------------------------------------------------------------------
-- other person cannot
select pg_temp.act_as(:G2);
select throws_ok(format($$select public.delete_blog_thread(%L)$$, :'nocleg'), 'PT403', null, 'guest cannot delete someone else''s thread');

-- author, other people commented -> cleared, comments stay
select pg_temp.act_as(:G1);
select is(public.delete_blog_thread(:'nocleg'), 'hidden', 'author with other comments: soft delete');
reset role;
select ok((select deleted_at is not null and title is null and body is null from public.event_blog_threads where id = :'nocleg'),
          'content cleared');
select is((select count(*)::int from public.event_blog_comments where thread_id = :'nocleg'), 2, 'comments stay');
select is((select count(*)::int from public.event_blog_reactions where thread_id = :'nocleg'), 0, 'thread reactions removed');

select pg_temp.act_as(:G2);
select throws_ok(format($$insert into public.event_blog_comments (thread_id, body) values (%L, 'Halo?')$$, :'nocleg'),
                 'PT400', null, 'no new comments under a deleted thread');
select throws_ok(format($$select public.toggle_blog_reaction(%L, null, 'heart')$$, :'nocleg'),
                 'PT400', null, 'no reactions on a deleted thread');
select pg_temp.act_as(:G1);
update public.event_blog_threads set title = 'Wracam' where id = :'nocleg';
reset role;
select ok((select title is null from public.event_blog_threads where id = :'nocleg'), 'deleted thread cannot be edited');

-- last comment of other people goes -> thread goes (author's comment with it)
select pg_temp.act_as(:G2);
delete from public.event_blog_comments where id = :'c_ola';
reset role;
select is((select count(*)::int from public.event_blog_threads where id = :'nocleg'), 0, 'cleared thread removed with the last other comment');
select is((select count(*)::int from public.event_blog_comments where id = :'c_ala'), 0, 'author''s comment removed with it');

-- author, only own comments -> removed
select pg_temp.act_as(:G2);
insert into public.event_blog_threads (event_id, title, body) values (:'ev', 'Prezenty', 'Lista prezentów?');
reset role;
select id as prezenty from public.event_blog_threads where title = 'Prezenty' \gset
select pg_temp.act_as(:G2);
insert into public.event_blog_comments (thread_id, body) values (:'prezenty', 'Dopiszę później');
select is(public.delete_blog_thread(:'prezenty'), 'deleted', 'author without other comments: removed');
reset role;
select is((select count(*)::int from public.event_blog_comments where thread_id = :'prezenty'), 0, 'own comments removed too');

-- organiser moderates someone else's thread with comments -> removed
select pg_temp.act_as(:G1);
insert into public.event_blog_threads (event_id, title, body) values (:'ev', 'Spam', 'Spam');
reset role;
select id as spam from public.event_blog_threads where title = 'Spam' \gset
select pg_temp.act_as(:G2);
insert into public.event_blog_comments (thread_id, body) values (:'spam', 'Hmm');
select id as c_spam from public.event_blog_comments where body = 'Hmm' \gset
select pg_temp.act_as(:E);
delete from public.event_blog_comments where id = :'c_spam';
reset role;
select is((select count(*)::int from public.event_blog_comments where id = :'c_spam'), 0, 'EDITOR deletes someone else''s comment');
select pg_temp.act_as(:G2);
insert into public.event_blog_comments (thread_id, body) values (:'spam', 'Hmm 2');
select pg_temp.act_as(:B);
select is(public.delete_blog_thread(:'spam'), 'deleted', 'ADMIN removes someone else''s thread');
reset role;
select is((select count(*)::int from public.event_blog_comments where thread_id = :'spam'), 0, 'its comments removed');

-- thread of a deleted account (created_by null) - only organisers delete it ---------
select pg_temp.act_as(:G1);
insert into public.event_blog_threads (event_id, title, body) values (:'ev', 'Sierota', 'Autor usunął konto');
reset role;
select id as sierota from public.event_blog_threads where title = 'Sierota' \gset
update public.event_blog_threads set created_by = null where id = :'sierota';
select pg_temp.act_as(:G2);
select throws_ok(format($$select public.delete_blog_thread(%L)$$, :'sierota'), 'PT403', null,
                 'guest cannot delete a thread without an author');
select pg_temp.act_as(:E);
select is(public.delete_blog_thread(:'sierota'), 'deleted', 'EDITOR deletes a thread without an author');

-- outsiders learn nothing about a thread through comments / reactions -------------
select pg_temp.act_as(:G1);
insert into public.event_blog_threads (event_id, title, body) values (:'ev', 'Ukryty', 'x');
reset role;
select id as ukryty from public.event_blog_threads where title = 'Ukryty' \gset
select pg_temp.act_as(:G2);
insert into public.event_blog_comments (thread_id, body) values (:'ukryty', 'Komentarz');
select pg_temp.act_as(:G1);
select is(public.delete_blog_thread(:'ukryty'), 'hidden', 'setup: thread soft-deleted');
select pg_temp.act_as(:Z);
select throws_ok(format($$insert into public.event_blog_comments (thread_id, body) values (%L, 'x')$$, :'ukryty'),
                 'PT404', null, 'outsider: deleted thread looks like a missing one (comment)');
select throws_ok(format($$insert into public.event_blog_reactions (thread_id, kind) values (%L, 'heart')$$, :'ukryty'),
                 'PT404', null, 'outsider: deleted thread looks like a missing one (reaction)');

-- closed event: read only for everyone --------------------------------------------
select pg_temp.act_as(:G1);
insert into public.event_blog_comments (thread_id, body) values (:'powitanie', 'Cześć');
reset role;
select id as c_czesc from public.event_blog_comments where body = 'Cześć' \gset

select pg_temp.act_as(:B);
select public.set_event_closed(:'ev', true);

select pg_temp.act_as(:G1);
select is(jsonb_array_length(public.get_blog_threads(:'ev')), 2, 'closed event: still readable (incl. the soft-deleted one)');
select throws_ok(format($$insert into public.event_blog_threads (event_id, title, body) values (%L, 'x', 'y')$$, :'ev'),
                 '42501', null, 'closed event: guest cannot add a thread');
select throws_ok(format($$insert into public.event_blog_comments (thread_id, body) values (%L, 'x')$$, :'powitanie'),
                 '42501', null, 'closed event: guest cannot comment');
update public.event_blog_comments set body = 'Edycja' where id = :'c_czesc';
select throws_ok(format($$select public.toggle_blog_reaction(%L, null, 'heart')$$, :'powitanie'),
                 'PT403', null, 'closed event: no reactions');
select pg_temp.act_as(:E);
select throws_ok(format($$select public.delete_blog_thread(%L)$$, :'powitanie'), 'PT403', null, 'closed event: author cannot delete');
select pg_temp.act_as(:S);
select throws_ok(format($$select public.delete_blog_thread(%L)$$, :'powitanie'), 'PT403', null, 'closed event: super admin cannot delete');
delete from public.event_blog_comments where id = :'c_czesc';
reset role;
select ok((select body = 'Cześć' from public.event_blog_comments where id = :'c_czesc'), 'closed event: comment unchanged');

select pg_temp.act_as(:B);
select public.set_event_closed(:'ev', false);
select pg_temp.act_as(:G1);
select lives_ok(format($$insert into public.event_blog_comments (thread_id, body) values (%L, 'Znowu')$$, :'powitanie'),
                'reopened: comments again');

-- hidden again: guest read only, organiser still writes ---------------------------
select pg_temp.act_as(:B);
select public.set_event_section_visibility(:'ev', 'blog', false);
select pg_temp.act_as(:G1);
select throws_ok(format($$select public.delete_blog_thread(%L)$$, :'powitanie'), 'PT403', null, 'hidden: guest cannot delete');
select throws_ok(format($$insert into public.event_blog_comments (thread_id, body) values (%L, 'x')$$, :'powitanie'),
                 '42501', null, 'hidden: guest cannot comment');
select pg_temp.act_as(:E);
select is(public.delete_blog_thread(:'powitanie'), 'hidden', 'hidden: EDITOR deletes own thread (others commented)');

select * from finish();
rollback;
