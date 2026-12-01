-- =============================================================================
-- Blog ("Blog") - threads written by event members, comments under them and
-- reactions (heart, thumbs up, thumbs down) on threads and comments.
--
--   * event_sections 'blog'   - page section, hidden by default
--   * event_blog_threads      - title, body, author, dates; deleted_at marks a
--                               thread its author removed while other people's
--                               comments were under it (content cleared)
--   * event_blog_comments     - flat comments of a thread
--   * event_blog_reactions    - one reaction of a kind per person and target;
--                               up and down exclude each other
--
-- Access:
--   * read  - event members (RLS), through get_blog_threads() /
--             get_blog_comments() (SECURITY INVOKER - counts and author names
--             follow the caller's RLS).
--   * write - only while blog_open(): the event is not closed and the caller
--             is ADMIN / EDITOR (super admin) or a member with the section
--             visible. A closed event is read only for everyone (rule from
--             20261130100300_attendance_and_closed_events).
--   * thread - add (direct INSERT, author = caller), edit by the author
--             (direct UPDATE of title / body), delete through
--             delete_blog_thread():
--               - no comments of other people -> removed with its comments;
--               - other people commented      -> content cleared, deleted_at
--                 set, comments stay, no new comments or thread reactions;
--               - ADMIN / EDITOR on someone else's thread (moderation) or on
--                 an already cleared one -> removed with its comments.
--             A cleared thread disappears by itself once no comments of other
--             people are left under it.
--   * comment - add / edit by the author, delete by the author or ADMIN /
--             EDITOR (direct INSERT / UPDATE / DELETE).
--   * reaction - toggle_blog_reaction() (SECURITY INVOKER, RLS on the table).
--
-- SECURITY DEFINER (search_path = '', schema-qualified names, no EXECUTE for
-- anon; the triggers have no EXECUTE for anyone):
--   * blog_open()             - used by RLS policies; reads event_sections and
--                               is_event_closed(), which the caller cannot call
--                               (same as shopping_list_open()).
--   * prepare_blog_thread() / prepare_blog_comment() / prepare_blog_reaction()
--                             - limits count all rows of the event, event_id is
--                               copied from a target the caller may not see;
--                               non-members get PT404 before RLS decides.
--   * cleanup_deleted_blog_thread() - removes a cleared thread (threads have no
--                               DELETE grant) when someone else deletes the
--                               last comment of other people.
--   * delete_blog_thread()    - needs every comment of the thread, writes
--                               deleted_at and removes other people's
--                               comments; checks the caller for this thread.
-- =============================================================================

create type public.blog_reaction as enum ('heart', 'up', 'down');

-- -----------------------------------------------------------------------------
-- threads
-- -----------------------------------------------------------------------------
create table public.event_blog_threads (
  id         uuid        primary key default gen_random_uuid(),
  event_id   uuid        not null references public.events (id) on delete cascade,
  created_by uuid        default auth.uid()
                         constraint event_blog_threads_created_by_fkey
                         references public.profiles (id) on delete set null,
  title      text,
  body       text,
  created_at timestamptz not null default now(),
  -- last change of title / body (equal to created_at until edited)
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint event_blog_threads_content check (
    (deleted_at is null
       and char_length(title) between 1 and 150
       and char_length(body) between 1 and 5000)
    or (deleted_at is not null and title is null and body is null)
  )
);

create index event_blog_threads_event_idx on public.event_blog_threads (event_id, created_at desc, id desc);
create index event_blog_threads_created_by_idx on public.event_blog_threads (created_by);

-- -----------------------------------------------------------------------------
-- comments (event_id copied from the thread by the trigger)
-- -----------------------------------------------------------------------------
create table public.event_blog_comments (
  id         uuid        primary key default gen_random_uuid(),
  thread_id  uuid        not null references public.event_blog_threads (id) on delete cascade,
  event_id   uuid        not null references public.events (id) on delete cascade,
  created_by uuid        default auth.uid()
                         constraint event_blog_comments_created_by_fkey
                         references public.profiles (id) on delete set null,
  body       text        not null
                         constraint event_blog_comments_body_length check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index event_blog_comments_thread_idx on public.event_blog_comments (thread_id, created_at, id);
create index event_blog_comments_event_idx on public.event_blog_comments (event_id);
create index event_blog_comments_created_by_idx on public.event_blog_comments (created_by);

-- -----------------------------------------------------------------------------
-- reactions - target is a thread or a comment (exactly one)
-- -----------------------------------------------------------------------------
create table public.event_blog_reactions (
  id         uuid                 primary key default gen_random_uuid(),
  event_id   uuid                 not null references public.events (id) on delete cascade,
  thread_id  uuid                 references public.event_blog_threads (id) on delete cascade,
  comment_id uuid                 references public.event_blog_comments (id) on delete cascade,
  user_id    uuid                 not null default auth.uid()
                                  references public.profiles (id) on delete cascade,
  kind       public.blog_reaction not null,
  created_at timestamptz          not null default now(),
  constraint event_blog_reactions_one_target check (num_nonnulls(thread_id, comment_id) = 1)
);

-- one reaction of a kind per person and target
create unique index event_blog_reactions_thread_kind_key
  on public.event_blog_reactions (thread_id, user_id, kind) where thread_id is not null;
create unique index event_blog_reactions_comment_kind_key
  on public.event_blog_reactions (comment_id, user_id, kind) where comment_id is not null;
-- up and down exclude each other
create unique index event_blog_reactions_thread_vote_key
  on public.event_blog_reactions (thread_id, user_id) where thread_id is not null and kind <> 'heart';
create unique index event_blog_reactions_comment_vote_key
  on public.event_blog_reactions (comment_id, user_id) where comment_id is not null and kind <> 'heart';

create index event_blog_reactions_event_idx on public.event_blog_reactions (event_id);
create index event_blog_reactions_user_idx on public.event_blog_reactions (user_id);

-- -----------------------------------------------------------------------------
-- grants - event_id (comments, reactions), authors, dates and deleted_at are
-- never set by the client. Threads are deleted only by delete_blog_thread().
-- -----------------------------------------------------------------------------
alter table public.event_blog_threads enable row level security;
alter table public.event_blog_comments enable row level security;
alter table public.event_blog_reactions enable row level security;

revoke all on public.event_blog_threads from anon, authenticated;
revoke all on public.event_blog_comments from anon, authenticated;
revoke all on public.event_blog_reactions from anon, authenticated;

grant select on public.event_blog_threads to authenticated;
grant insert (event_id, title, body) on public.event_blog_threads to authenticated;
grant update (title, body) on public.event_blog_threads to authenticated;

grant select on public.event_blog_comments to authenticated;
grant insert (thread_id, body) on public.event_blog_comments to authenticated;
grant update (body) on public.event_blog_comments to authenticated;
grant delete on public.event_blog_comments to authenticated;

grant select on public.event_blog_reactions to authenticated;
grant insert (thread_id, comment_id, kind) on public.event_blog_reactions to authenticated;
grant delete on public.event_blog_reactions to authenticated;

-- -----------------------------------------------------------------------------
-- blog_open - the caller may write in the event's blog: the event is not
-- closed and (organiser, or member with the section visible). SECURITY
-- DEFINER like shopping_list_open(): reads event_sections / is_event_closed()
-- regardless of the caller's privileges.
-- -----------------------------------------------------------------------------
create function public.blog_open(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not public.is_event_closed(p_event_id)
     and (
           public.has_event_role(p_event_id, array['ADMIN', 'EDITOR']::public.event_role[])
           or (
                public.is_event_member(p_event_id)
                and exists (
                      select 1
                      from public.event_sections s
                      where s.event_id = p_event_id
                        and s.section = 'blog'
                        and s.is_visible
                    )
              )
         );
$$;

-- -----------------------------------------------------------------------------
-- policies
-- -----------------------------------------------------------------------------
create policy "Event members read blog threads"
on public.event_blog_threads for select to authenticated
using (public.is_event_member(event_id));

create policy "Members add blog threads as themselves"
on public.event_blog_threads for insert to authenticated
with check (created_by = (select auth.uid()) and public.blog_open(event_id));

create policy "Authors edit their blog threads"
on public.event_blog_threads for update to authenticated
using (created_by = (select auth.uid()) and deleted_at is null and public.blog_open(event_id))
with check (created_by = (select auth.uid()) and deleted_at is null and public.blog_open(event_id));

create policy "Event members read blog comments"
on public.event_blog_comments for select to authenticated
using (public.is_event_member(event_id));

create policy "Members add blog comments as themselves"
on public.event_blog_comments for insert to authenticated
with check (created_by = (select auth.uid()) and public.blog_open(event_id));

create policy "Authors edit their blog comments"
on public.event_blog_comments for update to authenticated
using (created_by = (select auth.uid()) and public.blog_open(event_id))
with check (created_by = (select auth.uid()) and public.blog_open(event_id));

create policy "Authors and organisers delete blog comments"
on public.event_blog_comments for delete to authenticated
using (
  public.blog_open(event_id)
  and (
    created_by = (select auth.uid())
    or public.has_event_role(event_id, array['ADMIN', 'EDITOR']::public.event_role[])
  )
);

create policy "Event members read blog reactions"
on public.event_blog_reactions for select to authenticated
using (public.is_event_member(event_id));

create policy "Members react as themselves"
on public.event_blog_reactions for insert to authenticated
with check (user_id = (select auth.uid()) and public.blog_open(event_id));

create policy "Members remove their reactions"
on public.event_blog_reactions for delete to authenticated
using (user_id = (select auth.uid()) and public.blog_open(event_id));

-- -----------------------------------------------------------------------------
-- triggers - trimmed texts, updated_at on content changes, event_id of
-- comments / reactions from their target, limits on insert.
-- SECURITY DEFINER: limits count all rows of the event and the target is read
-- regardless of the caller's RLS (the policies decide afterwards - WITH CHECK
-- runs on the row returned by BEFORE triggers).
-- -----------------------------------------------------------------------------
create function public.prepare_blog_thread()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.deleted_at is not null then
    return new;
  end if;

  new.title := btrim(coalesce(new.title, ''), E' \t\r\n');
  new.body := btrim(coalesce(new.body, ''), E' \t\r\n');

  if tg_op = 'INSERT' then
    -- concurrent inserts into one event wait here, so the limits hold
    perform pg_advisory_xact_lock(hashtextextended('event_blog_threads:' || new.event_id::text, 0));

    if (select count(*) from public.event_blog_threads t where t.event_id = new.event_id) >= 500 then
      raise exception 'Blog może mieć najwyżej 500 wątków.' using errcode = 'PT400';
    end if;

    if new.created_by is not null
       and (select count(*) from public.event_blog_threads t
            where t.event_id = new.event_id and t.created_by = new.created_by) >= 50 then
      raise exception 'Możesz założyć najwyżej 50 wątków.' using errcode = 'PT400';
    end if;

    new.updated_at := new.created_at;
  elsif (new.title, new.body) is distinct from (old.title, old.body) then
    new.updated_at := now();
  end if;

  return new;
end;
$$;

create trigger event_blog_threads_prepare
before insert or update on public.event_blog_threads
for each row
execute function public.prepare_blog_thread();

create function public.prepare_blog_comment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_id   uuid;
  v_deleted_at timestamptz;
begin
  new.body := btrim(coalesce(new.body, ''), E' \t\r\n');

  if tg_op = 'INSERT' then
    -- the thread row is locked: no new comment slips in while it is deleted
    select t.event_id, t.deleted_at
    into v_event_id, v_deleted_at
    from public.event_blog_threads t
    where t.id = new.thread_id
    for share;

    -- non-members learn nothing about the thread (not even that it was deleted)
    if v_event_id is null or not public.is_event_member(v_event_id) then
      raise exception 'Nie znaleziono wątku.' using errcode = 'PT404';
    end if;

    if v_deleted_at is not null then
      raise exception 'Wątek został usunięty - nie można go komentować.' using errcode = 'PT400';
    end if;

    new.event_id := v_event_id;

    perform pg_advisory_xact_lock(hashtextextended('event_blog_comments:' || new.thread_id::text, 0));

    if (select count(*) from public.event_blog_comments c where c.thread_id = new.thread_id) >= 500 then
      raise exception 'Wątek może mieć najwyżej 500 komentarzy.' using errcode = 'PT400';
    end if;

    new.updated_at := new.created_at;
  elsif new.body is distinct from old.body then
    new.updated_at := now();
  end if;

  return new;
end;
$$;

create trigger event_blog_comments_prepare
before insert or update on public.event_blog_comments
for each row
execute function public.prepare_blog_comment();

create function public.prepare_blog_reaction()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_id   uuid;
  v_deleted_at timestamptz;
begin
  if new.thread_id is not null then
    -- locked like in prepare_blog_comment: a reaction does not slip in after
    -- delete_blog_thread() cleared the reactions of a thread it soft-deleted
    select t.event_id, t.deleted_at
    into v_event_id, v_deleted_at
    from public.event_blog_threads t
    where t.id = new.thread_id
    for share;
  else
    select c.event_id
    into v_event_id
    from public.event_blog_comments c
    where c.id = new.comment_id;
  end if;

  -- non-members learn nothing about the target
  if v_event_id is null or not public.is_event_member(v_event_id) then
    raise exception 'Nie znaleziono wpisu.' using errcode = 'PT404';
  end if;

  if v_deleted_at is not null then
    raise exception 'Wątek został usunięty.' using errcode = 'PT400';
  end if;

  new.event_id := v_event_id;
  return new;
end;
$$;

create trigger event_blog_reactions_prepare
before insert on public.event_blog_reactions
for each row
execute function public.prepare_blog_reaction();

-- A cleared thread goes away once no comments of other people are left
-- (the author's own comments go with it). SECURITY DEFINER: threads have no
-- DELETE grant and the deleting person may not be the thread's author.
create function public.cleanup_deleted_blog_thread()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.event_blog_threads t
  where t.id = old.thread_id
    and t.deleted_at is not null
    and not exists (
      select 1
      from public.event_blog_comments c
      where c.thread_id = t.id
        and c.created_by is distinct from t.created_by
    );

  return null;
end;
$$;

create trigger event_blog_comments_cleanup
after delete on public.event_blog_comments
for each row
execute function public.cleanup_deleted_blog_thread();

-- -----------------------------------------------------------------------------
-- delete_blog_thread - returns 'deleted' (removed with its comments) or
-- 'hidden' (content cleared, comments of other people stay).
-- SECURITY DEFINER: choosing between the two needs every comment of the
-- thread, the soft delete sets columns the client cannot write and the hard
-- delete removes other people's comments; the caller is checked against this
-- thread below.
-- -----------------------------------------------------------------------------
create function public.delete_blog_thread(p_thread_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid        uuid := auth.uid();
  v_event_id   uuid;
  v_author     uuid;
  v_deleted_at timestamptz;
  v_is_author  boolean;
  v_organizer  boolean;
begin
  if v_uid is null then
    raise exception 'Wymagana sesja użytkownika.' using errcode = 'PT401';
  end if;

  select t.event_id, t.created_by, t.deleted_at
  into v_event_id, v_author, v_deleted_at
  from public.event_blog_threads t
  where t.id = p_thread_id
  for update;

  if v_event_id is null or not public.is_event_member(v_event_id) then
    raise exception 'Nie znaleziono wątku.' using errcode = 'PT404';
  end if;

  if public.is_event_closed(v_event_id) then
    raise exception 'Wydarzenie jest zakończone - blog tylko do podglądu.' using errcode = 'PT403';
  end if;

  -- coalesce: a thread of a deleted account (created_by null) has no author
  -- - NULL here would skip the permission check below
  v_is_author := coalesce(v_author = v_uid, false);
  v_organizer := public.has_event_role(v_event_id, array['ADMIN', 'EDITOR']::public.event_role[]);

  if not v_organizer and not (v_is_author and public.blog_open(v_event_id)) then
    raise exception 'Możesz usunąć tylko własny wątek.' using errcode = 'PT403';
  end if;

  if v_is_author and v_deleted_at is null and exists (
       select 1
       from public.event_blog_comments c
       where c.thread_id = p_thread_id
         and c.created_by is distinct from v_author
     ) then
    update public.event_blog_threads t
    set deleted_at = now(), title = null, body = null
    where t.id = p_thread_id;

    delete from public.event_blog_reactions r where r.thread_id = p_thread_id;
    return 'hidden';
  end if;

  if v_deleted_at is not null and not v_organizer then
    -- already cleared - it goes away with the last comment of other people
    return 'hidden';
  end if;

  delete from public.event_blog_threads t where t.id = p_thread_id;
  return 'deleted';
end;
$$;

-- -----------------------------------------------------------------------------
-- reading (SECURITY INVOKER - RLS of the caller applies)
-- -----------------------------------------------------------------------------

-- Reaction counts of one target and the caller's own reactions.
create function public.blog_reaction_summary(p_thread_id uuid, p_comment_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'heart', count(*) filter (where r.kind = 'heart'),
    'up',    count(*) filter (where r.kind = 'up'),
    'down',  count(*) filter (where r.kind = 'down'),
    'mine',  coalesce(jsonb_agg(r.kind order by r.kind) filter (where r.user_id = auth.uid()), '[]'::jsonb)
  )
  from public.event_blog_reactions r
  where r.thread_id = p_thread_id
     or r.comment_id = p_comment_id;
$$;

-- Threads of the event, newest first. Next page: created_at and id of the
-- last thread received (p_before_created_at, p_before_id).
create function public.get_blog_threads(
  p_event_id          uuid,
  p_before_created_at timestamptz default null,
  p_before_id         uuid default null,
  p_limit             integer default 20
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(x.item order by x.created_at desc, x.id desc), '[]'::jsonb)
  from (
    select t.id,
           t.created_at,
           jsonb_build_object(
             'id', t.id,
             'title', t.title,
             'body', t.body,
             'created_at', t.created_at,
             'updated_at', t.updated_at,
             'deleted_at', t.deleted_at,
             'created_by', t.created_by,
             'author_name', p.display_name,
             'comment_count', (select count(*) from public.event_blog_comments c where c.thread_id = t.id),
             'reactions', public.blog_reaction_summary(t.id, null)
           ) as item
    from public.event_blog_threads t
    left join public.profiles p on p.id = t.created_by
    where t.event_id = p_event_id
      and (
        p_before_created_at is null
        or (t.created_at, t.id) < (p_before_created_at, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
      )
    order by t.created_at desc, t.id desc
    limit least(greatest(coalesce(p_limit, 20), 1), 50)
  ) x;
$$;

-- Comments of one thread, oldest first.
create function public.get_blog_comments(p_thread_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id,
           'thread_id', c.thread_id,
           'body', c.body,
           'created_at', c.created_at,
           'updated_at', c.updated_at,
           'created_by', c.created_by,
           'author_name', p.display_name,
           'reactions', public.blog_reaction_summary(null, c.id)
         ) order by c.created_at, c.id), '[]'::jsonb)
  from public.event_blog_comments c
  left join public.profiles p on p.id = c.created_by
  where c.thread_id = p_thread_id;
$$;

-- -----------------------------------------------------------------------------
-- toggle_blog_reaction - the caller's reaction of p_kind on a thread or a
-- comment is added or taken back; up replaces down and the other way round.
-- Returns the new summary of the target. SECURITY INVOKER - the table's RLS
-- applies; blog_open() is checked first only for a clear error message.
-- -----------------------------------------------------------------------------
create function public.toggle_blog_reaction(
  p_thread_id  uuid,
  p_comment_id uuid,
  p_kind       public.blog_reaction
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_uid      uuid := auth.uid();
  v_event_id uuid;
begin
  if v_uid is null then
    raise exception 'Wymagana sesja użytkownika.' using errcode = 'PT401';
  end if;

  if num_nonnulls(p_thread_id, p_comment_id) <> 1 or p_kind is null then
    raise exception 'Nieprawidłowa reakcja.' using errcode = 'PT400';
  end if;

  if p_thread_id is not null then
    select t.event_id into v_event_id from public.event_blog_threads t where t.id = p_thread_id;
  else
    select c.event_id into v_event_id from public.event_blog_comments c where c.id = p_comment_id;
  end if;

  if v_event_id is null then
    raise exception 'Nie znaleziono wpisu.' using errcode = 'PT404';
  end if;

  if not public.blog_open(v_event_id) then
    raise exception 'Nie można teraz zmienić reakcji.' using errcode = 'PT403';
  end if;

  delete from public.event_blog_reactions r
  where r.user_id = v_uid
    and r.kind = p_kind
    and (r.thread_id = p_thread_id or r.comment_id = p_comment_id);

  if not found then
    if p_kind <> 'heart' then
      delete from public.event_blog_reactions r
      where r.user_id = v_uid
        and r.kind <> 'heart'
        and (r.thread_id = p_thread_id or r.comment_id = p_comment_id);
    end if;

    insert into public.event_blog_reactions (thread_id, comment_id, kind)
    values (p_thread_id, p_comment_id, p_kind);
  end if;

  return public.blog_reaction_summary(p_thread_id, p_comment_id);
end;
$$;

-- -----------------------------------------------------------------------------
-- page section - existing events get it right before "Dojazd" (wherever the
-- ADMIN put it), hidden; new events through insert_default_event_sections.
-- -----------------------------------------------------------------------------
update public.event_sections s
set position = s.position + 1
from public.event_sections l
where l.event_id = s.event_id
  and l.section = 'location'
  and s.position >= l.position
  and not exists (
    select 1 from public.event_sections b where b.event_id = s.event_id and b.section = 'blog'
  );

insert into public.event_sections (event_id, section, position, is_visible, eyebrow, title, description, content_body)
select l.event_id, 'blog', l.position - 1, false, 'Rozmowy', 'Blog',
       'Napisz, co słychać, zadaj pytanie albo podziel się wspomnieniem. Inni mogą komentować i reagować.',
       'Nie ma jeszcze żadnego wątku - napisz pierwszy!'
from public.event_sections l
where l.section = 'location'
on conflict (event_id, section) do nothing;

-- Same rows as 20261130100100_event_admin_config plus 'blog'.
create or replace function public.insert_default_event_sections(p_event_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.event_sections (event_id, section, position, is_visible, eyebrow, title, description, content_body)
  values
    (p_event_id, 'gallery',    0, true,  'Wspomnienia',   'Galeria zdjęć',
     'Kliknij zdjęcie, aby je powiększyć. Dodawaj własne kadry przyciskiem w nagłówku.',
     'Bądź pierwszą osobą, która doda zdjęcie!'),
    (p_event_id, 'couple',     1, true,  'O nas',         null,              null, null),
    (p_event_id, 'schedule',   2, true,  'Informacje',    'Plan wydarzenia', null, null),
    -- content not configurable yet - hidden until it is
    (p_event_id, 'seating',    3, false, 'Informacje',    'Rozmieszczenie gości', null, null),
    -- hidden until the ADMIN turns it on
    (p_event_id, 'shopping',   4, false, null,            'Lista zakupów',
     'Dopisz, czego brakuje albo co przyniesiesz. Przypisz się do rzeczy, którą się zajmiesz.',
     'Lista jest pusta - dodaj pierwszą rzecz!'),
    -- hidden until the ADMIN turns it on
    (p_event_id, 'attendance', 5, false, 'Potwierdzenie', 'Będziesz z nami?',
     'Daj znać, że przyjdziesz. Organizatorzy potwierdzą Twoje zgłoszenie.',
     'Dziękujemy! Organizatorzy wkrótce potwierdzą Twoje zgłoszenie.'),
    -- hidden until the ADMIN turns it on
    (p_event_id, 'blog',       6, false, 'Rozmowy',       'Blog',
     'Napisz, co słychać, zadaj pytanie albo podziel się wspomnieniem. Inni mogą komentować i reagować.',
     'Nie ma jeszcze żadnego wątku - napisz pierwszy!'),
    (p_event_id, 'location',   7, true,  'Jak dojechać',  'Dojazd',          null, null),
    (p_event_id, 'contact',    8, true,  'Kontakt',       'Masz pytania?',
     'W razie pytań dotyczących dojazdu lub programu - śmiało piszcie lub dzwońcie.', null),
    (p_event_id, 'footer',     9, true,  null,            null,              null,
     'Dziękujemy, że jesteście z nami.')
  on conflict (event_id, section) do nothing;

  insert into public.event_shopping_settings (event_id)
  values (p_event_id)
  on conflict do nothing;
$$;

-- -----------------------------------------------------------------------------
-- Grants
-- -----------------------------------------------------------------------------
revoke execute on function public.blog_open(uuid)                                      from public, anon;
revoke execute on function public.prepare_blog_thread()                                from public, anon, authenticated;
revoke execute on function public.prepare_blog_comment()                               from public, anon, authenticated;
revoke execute on function public.prepare_blog_reaction()                              from public, anon, authenticated;
revoke execute on function public.cleanup_deleted_blog_thread()                        from public, anon, authenticated;
revoke execute on function public.delete_blog_thread(uuid)                             from public, anon;
revoke execute on function public.blog_reaction_summary(uuid, uuid)                    from public, anon;
revoke execute on function public.get_blog_threads(uuid, timestamptz, uuid, integer)   from public, anon;
revoke execute on function public.get_blog_comments(uuid)                              from public, anon;
revoke execute on function public.toggle_blog_reaction(uuid, uuid, public.blog_reaction) from public, anon;

-- blog_open is called from RLS policies, which run as the caller
grant execute on function public.blog_open(uuid)                                      to authenticated;
grant execute on function public.delete_blog_thread(uuid)                             to authenticated;
grant execute on function public.blog_reaction_summary(uuid, uuid)                    to authenticated;
grant execute on function public.get_blog_threads(uuid, timestamptz, uuid, integer)   to authenticated;
grant execute on function public.get_blog_comments(uuid)                              to authenticated;
grant execute on function public.toggle_blog_reaction(uuid, uuid, public.blog_reaction) to authenticated;
