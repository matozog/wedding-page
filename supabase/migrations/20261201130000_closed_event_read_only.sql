-- =============================================================================
-- A closed event is read only in the sections that guests edit.
--
-- Rule for every section with content added by guests (now the shopping
-- list, later others): while events.closed_at is set nobody - members,
-- EDITOR, ADMIN, super admin - adds, changes or removes that content.
-- Reading stays as it was. Reopening the event restores editing. Check it
-- with public.is_event_closed() (20261201120050_event_closing) inside the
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
