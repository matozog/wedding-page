-- =============================================================================
-- Attendance confirmation by the guest.
--
-- Flow:
--   1. A member of the event (anonymous or Google account, or the super admin)
--      presses "Potwierdź obecność" - request_attendance() adds a request.
--      The button stays blocked while the request waits.
--   2. The event ADMIN links the account to a guest on the guest list -
--      assign_attendance() sets guests.user_id and attendance = CONFIRMED
--      (optionally CONFIRMED for chosen members of the same household too).
--   3. "Linked" is guests.user_id (unique per event, existed since
--      20261121100600_event_planning) - the request row stays as the history.
--   4. unlink_guest_profile() - the ADMIN unlinks; the request is pending
--      again (the ADMIN picks the right guest).
--      dismiss_attendance_request() - the ADMIN rejects a pending request or
--      dismisses a withdrawn one; the guest can send a new request.
--   5. withdraw_my_attendance() - the guest withdraws: a pending request is
--      removed, a confirmed one is unlinked, its guest goes back to UNKNOWN
--      (only if still CONFIRMED) and the request is marked withdrawn so the
--      ADMIN sees it.
--   6. Leaving the event (remove_member) removes the request and the link.
--   7. A closed event (events.closed_at, 20261130100100_event_admin_config) takes
--      no requests and no withdrawals; organisers still manage links.
--
-- Access: the guest reads only their own request; ADMIN / EDITOR read all
-- requests of the event, only the ADMIN (and the super admin) decides.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- table
-- -----------------------------------------------------------------------------
create table public.attendance_requests (
  event_id     uuid        not null references public.events (id) on delete cascade,
  user_id      uuid        not null references public.profiles (id) on delete cascade,
  created_at   timestamptz not null default now(),
  -- set when a confirmed guest withdraws; null - pending or linked
  withdrawn_at timestamptz,
  primary key (event_id, user_id)
);

create index attendance_requests_user_id_idx on public.attendance_requests (user_id);

alter table public.attendance_requests enable row level security;

revoke all on public.attendance_requests from anon, authenticated;
grant select, delete on public.attendance_requests to authenticated;

create policy "Own request, organisers see all"
on public.attendance_requests
for select
to authenticated
using (
  user_id = (select auth.uid())
  or public.has_event_role(event_id, array['ADMIN', 'EDITOR']::public.event_role[])
);

create policy "Admins delete requests"
on public.attendance_requests
for delete
to authenticated
using (public.has_event_role(event_id, array['ADMIN']::public.event_role[]));

-- -----------------------------------------------------------------------------
-- guests.user_id may point only at someone with an active request in the
-- event - the panel links accounts through requests, nobody links a random
-- profile (direct UPDATE by the ADMIN included).
-- Linking and unlinking is ADMIN only: an EDITOR may update guests (seating),
-- but a direct write of user_id by the API role (current_user =
-- 'authenticated') needs the ADMIN role, the same as assign_attendance /
-- unlink_guest_profile (SECURITY INVOKER, so they pass through here too).
-- SECURITY DEFINER callers (withdraw, leave trigger) and FK actions (profile
-- deleted -> set null) run as the table owner and only clear user_id.
-- SECURITY INVOKER: the ADMIN reads requests of the event through RLS.
-- -----------------------------------------------------------------------------
create function public.guests_check_user_link()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon')
     and (
       (tg_op = 'INSERT' and new.user_id is not null)
       or (tg_op = 'UPDATE'
           and (new.user_id is distinct from old.user_id
                or (new.user_id is not null and new.event_id is distinct from old.event_id)))
     )
     and not public.has_event_role(new.event_id, array['ADMIN']::public.event_role[]) then
    raise exception 'Tylko administrator wydarzenia może przypisywać konta do gości.' using errcode = 'PT403';
  end if;

  if new.user_id is not null
     and (tg_op = 'INSERT' or new.user_id is distinct from old.user_id or new.event_id is distinct from old.event_id)
     and not exists (
       select 1
       from public.attendance_requests r
       where r.event_id = new.event_id
         and r.user_id = new.user_id
         and r.withdrawn_at is null
     ) then
    raise exception 'Konto można przypisać tylko na podstawie zgłoszenia obecności.' using errcode = 'PT400';
  end if;

  return new;
end;
$$;

create trigger guests_check_user_link
before insert or update of user_id, event_id on public.guests
for each row
execute function public.guests_check_user_link();

revoke execute on function public.guests_check_user_link() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- guest_display_name - the same name the panel shows (guestDisplayName).
-- Internal helper.
-- -----------------------------------------------------------------------------
create function public.guest_display_name(p_first_name text, p_last_name text, p_is_plus_one boolean)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    nullif(btrim(concat_ws(' ', nullif(btrim(p_first_name), ''), nullif(btrim(p_last_name), ''))), ''),
    case when p_is_plus_one then 'Osoba towarzysząca' else 'Bez imienia' end
  );
$$;

revoke execute on function public.guest_display_name(text, text, boolean) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- get_my_attendance - the caller's state in the event:
--   NONE (no request or withdrawn), PENDING, CONFIRMED (+ the guest's name).
-- SECURITY DEFINER: the guest has no access to guests rows (they hold the
-- organisers' notes); returns only the status and the linked guest's name.
-- -----------------------------------------------------------------------------
create function public.get_my_attendance(p_event_id uuid)
returns table (status text, guest_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Wymagana sesja użytkownika.' using errcode = 'PT401';
  end if;

  if not public.is_event_member(p_event_id) then
    raise exception 'Nie znaleziono wydarzenia.' using errcode = 'PT404';
  end if;

  return query
  select 'CONFIRMED'::text,
         public.guest_display_name(g.first_name, g.last_name, g.is_plus_one)
  from public.guests g
  where g.event_id = p_event_id
    and g.user_id = v_uid;

  if found then
    return;
  end if;

  return query
  select case
           when r.user_id is not null and r.withdrawn_at is null then 'PENDING'
           else 'NONE'
         end,
         null::text
  from (select 1) as one
  left join public.attendance_requests r
    on r.event_id = p_event_id
   and r.user_id = v_uid;
end;
$$;

-- -----------------------------------------------------------------------------
-- request_attendance - the caller (member of the event or the super admin,
-- with a profile) asks to be confirmed. Only while the section is visible.
-- A withdrawn request becomes pending again. Returns the new status.
-- SECURITY DEFINER: the table has no write grants - the request is always
-- the caller's own, with server-side created_at / withdrawn_at.
-- -----------------------------------------------------------------------------
create function public.request_attendance(p_event_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Wymagana sesja użytkownika.' using errcode = 'PT401';
  end if;

  if not public.is_event_member(p_event_id)
     or not exists (select 1 from public.profiles p where p.id = v_uid) then
    raise exception 'Nie znaleziono wydarzenia.' using errcode = 'PT404';
  end if;

  if not exists (
    select 1
    from public.event_sections s
    where s.event_id = p_event_id
      and s.section = 'attendance'
      and s.is_visible
  ) then
    raise exception 'Potwierdzanie obecności jest wyłączone.' using errcode = 'PT403';
  end if;

  if public.is_event_closed(p_event_id) then
    raise exception 'Wydarzenie jest zakończone - nie można już potwierdzać obecności.' using errcode = 'PT403';
  end if;

  if exists (select 1 from public.guests g where g.event_id = p_event_id and g.user_id = v_uid) then
    return 'CONFIRMED';
  end if;

  insert into public.attendance_requests (event_id, user_id)
  values (p_event_id, v_uid)
  on conflict (event_id, user_id) do update
    set created_at = now(),
        withdrawn_at = null
    where public.attendance_requests.withdrawn_at is not null;

  return 'PENDING';
end;
$$;

-- -----------------------------------------------------------------------------
-- withdraw_my_attendance - the caller withdraws their own request or
-- confirmation (never someone else's: everything keys on auth.uid()).
-- SECURITY DEFINER: unlinking changes the caller's guests row (user_id and
-- attendance only), which the guest's RLS does not allow.
-- -----------------------------------------------------------------------------
create function public.withdraw_my_attendance(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Wymagana sesja użytkownika.' using errcode = 'PT401';
  end if;

  if not public.is_event_member(p_event_id) then
    raise exception 'Nie znaleziono wydarzenia.' using errcode = 'PT404';
  end if;

  if public.is_event_closed(p_event_id) then
    raise exception 'Wydarzenie jest zakończone - nie można już zmienić potwierdzenia.' using errcode = 'PT403';
  end if;

  update public.guests g
  set user_id = null,
      attendance = case when g.attendance = 'CONFIRMED' then 'UNKNOWN' else g.attendance end
  where g.event_id = p_event_id
    and g.user_id = v_uid;

  if found then
    -- organisers should see it - keep the request, marked withdrawn
    insert into public.attendance_requests (event_id, user_id, withdrawn_at)
    values (p_event_id, v_uid, now())
    on conflict (event_id, user_id) do update set withdrawn_at = now();
    return;
  end if;

  -- not confirmed yet - nobody has acted on it, just remove it
  delete from public.attendance_requests r
  where r.event_id = p_event_id
    and r.user_id = v_uid
    and r.withdrawn_at is null;
end;
$$;

-- -----------------------------------------------------------------------------
-- list_attendance_requests - requests and linked accounts of the event for
-- ADMIN / EDITOR. One row per account:
--   state PENDING   - request waiting for a guest
--         LINKED    - account linked to guest_id
--         WITHDRAWN - confirmed guest withdrew (until dismissed)
-- SECURITY DEFINER: display names of accounts the organiser cannot see
-- through profiles RLS (e.g. the super admin without membership). Only names
-- and the anonymous flag leave the function - no e-mails.
-- -----------------------------------------------------------------------------
create function public.list_attendance_requests(p_event_id uuid)
returns table (
  user_id       uuid,
  display_name  text,
  is_anonymous  boolean,
  state         text,
  requested_at  timestamptz,
  withdrawn_at  timestamptz,
  guest_id      uuid,
  guest_name    text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null
     or not public.has_event_role(p_event_id, array['ADMIN', 'EDITOR']::public.event_role[]) then
    raise exception 'Brak uprawnień.' using errcode = 'PT403';
  end if;

  return query
  select p.id,
         p.display_name,
         p.is_anonymous,
         case
           when g.id is not null then 'LINKED'
           when r.withdrawn_at is not null then 'WITHDRAWN'
           else 'PENDING'
         end,
         r.created_at,
         r.withdrawn_at,
         g.id,
         case when g.id is not null then public.guest_display_name(g.first_name, g.last_name, g.is_plus_one) end
  from (
    select r2.user_id from public.attendance_requests r2 where r2.event_id = p_event_id
    union
    select g2.user_id from public.guests g2 where g2.event_id = p_event_id and g2.user_id is not null
  ) as acc
  join public.profiles p on p.id = acc.user_id
  left join public.attendance_requests r on r.event_id = p_event_id and r.user_id = acc.user_id
  left join public.guests g on g.event_id = p_event_id and g.user_id = acc.user_id
  order by coalesce(r.withdrawn_at, r.created_at) desc nulls last, p.display_name;
end;
$$;

-- -----------------------------------------------------------------------------
-- assign_attendance - the ADMIN links the account of a pending request to a
-- guest and marks the guest CONFIRMED. p_also_confirm - other guests of the
-- same household to mark CONFIRMED too (no account link).
-- SECURITY INVOKER: guests RLS (ADMIN) applies; the function adds the checks
-- and readable errors.
-- -----------------------------------------------------------------------------
create function public.assign_attendance(
  p_event_id     uuid,
  p_user_id      uuid,
  p_guest_id     uuid,
  p_also_confirm uuid[] default null
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_guest public.guests%rowtype;
begin
  if auth.uid() is null
     or not public.has_event_role(p_event_id, array['ADMIN']::public.event_role[]) then
    raise exception 'Brak uprawnień.' using errcode = 'PT403';
  end if;

  if not exists (
    select 1
    from public.attendance_requests r
    where r.event_id = p_event_id
      and r.user_id = p_user_id
      and r.withdrawn_at is null
  ) then
    raise exception 'Zgłoszenie nie istnieje albo zostało wycofane.' using errcode = 'PT404';
  end if;

  select g.*
  into v_guest
  from public.guests g
  where g.id = p_guest_id
    and g.event_id = p_event_id
  for update;

  if v_guest.id is null then
    raise exception 'Nie znaleziono gościa.' using errcode = 'PT404';
  end if;

  if v_guest.user_id is not null and v_guest.user_id <> p_user_id then
    raise exception 'Ten gość jest już przypisany do innego konta.' using errcode = 'PT409';
  end if;

  if exists (
    select 1
    from public.guests g
    where g.event_id = p_event_id
      and g.user_id = p_user_id
      and g.id <> p_guest_id
  ) then
    raise exception 'To konto jest już przypisane do innego gościa.' using errcode = 'PT409';
  end if;

  update public.guests g
  set user_id = p_user_id,
      attendance = 'CONFIRMED'
  where g.id = p_guest_id;

  if p_also_confirm is not null and cardinality(p_also_confirm) > 0 then
    if v_guest.group_id is null
       or exists (
         select 1
         from unnest(p_also_confirm) as x(id)
         where not exists (
           select 1
           from public.guests g
           where g.id = x.id
             and g.event_id = p_event_id
             and g.group_id = v_guest.group_id
         )
       ) then
      raise exception 'Potwierdzić razem można tylko osoby z tej samej grupy.' using errcode = 'PT400';
    end if;

    update public.guests g
    set attendance = 'CONFIRMED'
    where g.event_id = p_event_id
      and g.id = any (p_also_confirm);
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- unlink_guest_profile - the ADMIN unlinks the account from a guest. The
-- request stays, so it is pending again. Attendance is not changed.
-- -----------------------------------------------------------------------------
create function public.unlink_guest_profile(p_guest_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_event_id uuid;
begin
  select g.event_id into v_event_id from public.guests g where g.id = p_guest_id;

  if v_event_id is null then
    raise exception 'Nie znaleziono gościa.' using errcode = 'PT404';
  end if;

  if not public.has_event_role(v_event_id, array['ADMIN']::public.event_role[]) then
    raise exception 'Brak uprawnień.' using errcode = 'PT403';
  end if;

  update public.guests g
  set user_id = null
  where g.id = p_guest_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- dismiss_attendance_request - the ADMIN rejects a pending request or
-- dismisses a withdrawn one. A linked account has to be unlinked first.
-- -----------------------------------------------------------------------------
create function public.dismiss_attendance_request(p_event_id uuid, p_user_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if auth.uid() is null
     or not public.has_event_role(p_event_id, array['ADMIN']::public.event_role[]) then
    raise exception 'Brak uprawnień.' using errcode = 'PT403';
  end if;

  if exists (select 1 from public.guests g where g.event_id = p_event_id and g.user_id = p_user_id) then
    raise exception 'Najpierw odepnij konto od gościa.' using errcode = 'PT409';
  end if;

  delete from public.attendance_requests r
  where r.event_id = p_event_id
    and r.user_id = p_user_id;

  if not found then
    raise exception 'Nie znaleziono zgłoszenia.' using errcode = 'PT404';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- leaving the event - the request and the link go with the membership
-- (like shopping assignments; the super admin keeps access, so keeps them).
-- SECURITY DEFINER: changes rows of other people / guests the caller of
-- remove_member cannot touch.
-- -----------------------------------------------------------------------------
create function public.release_attendance_on_leave()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.profiles p where p.id = old.user_id and p.is_platform_admin) then
    return null;
  end if;

  update public.guests g
  set user_id = null
  where g.event_id = old.event_id
    and g.user_id = old.user_id;

  delete from public.attendance_requests r
  where r.event_id = old.event_id
    and r.user_id = old.user_id;

  return null;
end;
$$;

create trigger event_members_release_attendance
after delete on public.event_members
for each row
execute function public.release_attendance_on_leave();

revoke execute on function public.release_attendance_on_leave() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- grants
-- -----------------------------------------------------------------------------
revoke execute on function public.get_my_attendance(uuid)                          from public, anon;
revoke execute on function public.request_attendance(uuid)                         from public, anon;
revoke execute on function public.withdraw_my_attendance(uuid)                     from public, anon;
revoke execute on function public.list_attendance_requests(uuid)                   from public, anon;
revoke execute on function public.assign_attendance(uuid, uuid, uuid, uuid[])      from public, anon;
revoke execute on function public.unlink_guest_profile(uuid)                       from public, anon;
revoke execute on function public.dismiss_attendance_request(uuid, uuid)           from public, anon;

grant execute on function public.get_my_attendance(uuid)                     to authenticated;
grant execute on function public.request_attendance(uuid)                    to authenticated;
grant execute on function public.withdraw_my_attendance(uuid)                to authenticated;
grant execute on function public.list_attendance_requests(uuid)              to authenticated;
grant execute on function public.assign_attendance(uuid, uuid, uuid, uuid[]) to authenticated;
grant execute on function public.unlink_guest_profile(uuid)                  to authenticated;
grant execute on function public.dismiss_attendance_request(uuid, uuid)      to authenticated;

-- =============================================================================
-- A closed event is read only in the sections that guests edit.
--
-- Rule for every section with content added by guests (now the shopping
-- list, later others): while events.closed_at is set nobody - members,
-- EDITOR, ADMIN, super admin - adds, changes or removes that content.
-- Reading stays as it was. Reopening the event restores editing. Check it
-- with public.is_event_closed() (20261130100100_event_admin_config) inside the
-- section's access helper / RPCs.
--
-- Shopping list (20261127100100_shopping_list):
--   * shopping_list_open()  - false for everyone in a closed event
--                             (INSERT policy, assign RPC);
--   * UPDATE / DELETE        - the organiser branch also needs an open list,
--                             so ADMIN / EDITOR cannot edit a closed event;
--   * assign / unassign RPC  - explicit PT403 in a closed event.
--   * Leaving the event still clears the person's assignments:
--     release_shopping_assignments() runs as the table owner, RLS does not
--     apply to it.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- shopping_list_open - event open and (organiser, or member with the section
-- visible). SECURITY DEFINER as before: is_event_closed() is not exposed.
-- -----------------------------------------------------------------------------
create or replace function public.shopping_list_open(p_event_id uuid)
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
                        and s.section = 'shopping'
                        and s.is_visible
                    )
              )
         );
$$;

-- -----------------------------------------------------------------------------
-- UPDATE / DELETE - author or organiser, in both cases only while
-- shopping_list_open() (for an organiser that is "event open"; for the
-- author also "section visible", as before).
-- -----------------------------------------------------------------------------
drop policy "Authors and organisers edit shopping items" on public.event_shopping_items;
drop policy "Authors and organisers delete shopping items" on public.event_shopping_items;

create policy "Authors and organisers edit shopping items"
on public.event_shopping_items for update to authenticated
using (
  public.shopping_list_open(event_id)
  and (
    created_by = (select auth.uid())
    or public.has_event_role(event_id, array['ADMIN', 'EDITOR']::public.event_role[])
  )
);

create policy "Authors and organisers delete shopping items"
on public.event_shopping_items for delete to authenticated
using (
  public.shopping_list_open(event_id)
  and (
    created_by = (select auth.uid())
    or public.has_event_role(event_id, array['ADMIN', 'EDITOR']::public.event_role[])
  )
);

-- -----------------------------------------------------------------------------
-- assign / unassign - bodies from 20261127100100_shopping_list plus the
-- closed-event check (after the membership check, so non-members still learn
-- nothing about the event).
-- -----------------------------------------------------------------------------
create or replace function public.assign_shopping_item(p_item_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := auth.uid();
  v_event_id uuid;
  v_assigned uuid;
begin
  if v_uid is null then
    raise exception 'Wymagana sesja użytkownika.' using errcode = 'PT401';
  end if;

  select i.event_id, i.assigned_to
  into v_event_id, v_assigned
  from public.event_shopping_items i
  where i.id = p_item_id
  for update;

  if v_event_id is null or not public.is_event_member(v_event_id) then
    raise exception 'Nie znaleziono pozycji.' using errcode = 'PT404';
  end if;

  if public.is_event_closed(v_event_id) then
    raise exception 'Wydarzenie jest zakończone - lista tylko do podglądu.' using errcode = 'PT403';
  end if;

  if not public.shopping_list_open(v_event_id) or not public.shopping_assign_allowed(v_event_id) then
    raise exception 'Przypisywanie jest wyłączone.' using errcode = 'PT403';
  end if;

  if v_assigned = v_uid then
    return;
  end if;

  if v_assigned is not null then
    raise exception 'Ktoś już się tym zajmuje.' using errcode = 'PT409';
  end if;

  update public.event_shopping_items i
  set assigned_to = v_uid
  where i.id = p_item_id;
end;
$$;

create or replace function public.unassign_shopping_item(p_item_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := auth.uid();
  v_event_id uuid;
  v_assigned uuid;
begin
  if v_uid is null then
    raise exception 'Wymagana sesja użytkownika.' using errcode = 'PT401';
  end if;

  select i.event_id, i.assigned_to
  into v_event_id, v_assigned
  from public.event_shopping_items i
  where i.id = p_item_id
  for update;

  if v_event_id is null or not public.is_event_member(v_event_id) then
    raise exception 'Nie znaleziono pozycji.' using errcode = 'PT404';
  end if;

  if public.is_event_closed(v_event_id) then
    raise exception 'Wydarzenie jest zakończone - lista tylko do podglądu.' using errcode = 'PT403';
  end if;

  if v_assigned is null then
    return;
  end if;

  if v_assigned <> v_uid
     and not public.has_event_role(v_event_id, array['ADMIN', 'EDITOR']::public.event_role[]) then
    raise exception 'Możesz zrezygnować tylko z własnej pozycji.' using errcode = 'PT403';
  end if;

  update public.event_shopping_items i
  set assigned_to = null
  where i.id = p_item_id;
end;
$$;
