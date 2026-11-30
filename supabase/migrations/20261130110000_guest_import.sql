-- =============================================================================
-- Guest list import (XLSX in the panel).
--
-- The client parses the spreadsheet, validates rows, compares them with the
-- current list and sends only the changes, with references already resolved:
--
--   p_groups  [{ key, name }]                       groups to create
--   p_guests  [{ id | null, key,                    id = update, null = insert
--                group_id | group_key | null,
--                inviter_id | inviter_key | null, invited_jointly,
--                first_name, last_name, attendance, age_group,
--                is_plus_one, is_inviter, phone, email, address,
--                needs_accommodation, needs_transport, notes }]
--
-- *_key points at a group / guest created by the same import. Everything runs
-- in one transaction - any error rolls the whole import back. Nothing is
-- deleted.
--
-- SECURITY INVOKER: the guests / guest_groups RLS policies (ADMIN and EDITOR
-- add and edit) apply as for single edits. The panel offers import to the
-- ADMIN only (UI decision). Column limits, enums, the inviter rules and the
-- (event_id, ...) foreign keys are enforced by the existing constraints and
-- triggers.
--
-- Order: groups -> guest fields (incl. is_inviter) -> "od kogo". The inviter
-- check trigger needs the target's is_inviter already set, and a guest that
-- stops being an inviter releases its invitees first (guests_release_invitees),
-- then the rows from the file get the inviter they name.
-- =============================================================================

create function public.import_guests(p_event_id uuid, p_groups jsonb, p_guests jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item        jsonb;
  v_id          uuid;
  v_group_ids   jsonb := '{}'::jsonb;
  v_guest_ids   jsonb := '{}'::jsonb;
  v_group_id    uuid;
  v_inviter_id  uuid;
  v_created     integer := 0;
  v_updated     integer := 0;
  v_groups      integer := 0;
begin
  if p_event_id is null
     or not public.has_event_role(p_event_id, array['ADMIN', 'EDITOR']::public.event_role[]) then
    raise exception 'Brak uprawnień do listy gości.' using errcode = 'PT403';
  end if;

  if jsonb_typeof(p_groups) is distinct from 'array' or jsonb_typeof(p_guests) is distinct from 'array' then
    raise exception 'Nieprawidłowe dane importu.' using errcode = '22023';
  end if;

  if jsonb_array_length(p_guests) > 2000 or jsonb_array_length(p_groups) > 1000 then
    raise exception 'Import może mieć najwyżej 2000 gości i 1000 grup.' using errcode = '22023';
  end if;

  -- one import per event at a time
  perform pg_advisory_xact_lock(hashtextextended('guests:' || p_event_id::text, 0));

  -- groups -------------------------------------------------------------------
  for v_item in select * from jsonb_array_elements(p_groups)
  loop
    if coalesce(v_item ->> 'key', '') = '' or v_group_ids ? (v_item ->> 'key') then
      raise exception 'Nieprawidłowy klucz grupy.' using errcode = '22023';
    end if;

    insert into public.guest_groups (event_id, name)
    values (p_event_id, btrim(v_item ->> 'name'))
    returning id into v_id;

    v_group_ids := v_group_ids || jsonb_build_object(v_item ->> 'key', v_id);
    v_groups := v_groups + 1;
  end loop;

  -- guests: fields -------------------------------------------------------------
  for v_item in select * from jsonb_array_elements(p_guests)
  loop
    if coalesce(v_item ->> 'key', '') = '' or v_guest_ids ? (v_item ->> 'key') then
      raise exception 'Nieprawidłowy klucz gościa.' using errcode = '22023';
    end if;

    if v_item ->> 'group_key' is not null then
      if not v_group_ids ? (v_item ->> 'group_key') then
        raise exception 'Nie znaleziono grupy z importu.' using errcode = '22023';
      end if;
      v_group_id := (v_group_ids ->> (v_item ->> 'group_key'))::uuid;
    else
      v_group_id := (v_item ->> 'group_id')::uuid;
    end if;

    if v_item ->> 'id' is null then
      insert into public.guests (
        event_id, group_id, first_name, last_name, attendance, age_group,
        is_plus_one, is_inviter, phone, email, address,
        needs_accommodation, needs_transport, notes
      )
      values (
        p_event_id,
        v_group_id,
        v_item ->> 'first_name',
        v_item ->> 'last_name',
        (v_item ->> 'attendance')::public.attendance_likelihood,
        (v_item ->> 'age_group')::public.guest_age_group,
        coalesce((v_item ->> 'is_plus_one')::boolean, false),
        coalesce((v_item ->> 'is_inviter')::boolean, false),
        v_item ->> 'phone',
        v_item ->> 'email',
        v_item ->> 'address',
        coalesce((v_item ->> 'needs_accommodation')::boolean, false),
        coalesce((v_item ->> 'needs_transport')::boolean, false),
        v_item ->> 'notes'
      )
      returning id into v_id;

      v_created := v_created + 1;
    else
      update public.guests g
      set group_id    = v_group_id,
          first_name  = v_item ->> 'first_name',
          last_name   = v_item ->> 'last_name',
          attendance  = (v_item ->> 'attendance')::public.attendance_likelihood,
          age_group   = (v_item ->> 'age_group')::public.guest_age_group,
          is_plus_one = coalesce((v_item ->> 'is_plus_one')::boolean, false),
          is_inviter  = coalesce((v_item ->> 'is_inviter')::boolean, false),
          phone       = v_item ->> 'phone',
          email       = v_item ->> 'email',
          address     = v_item ->> 'address',
          needs_accommodation = coalesce((v_item ->> 'needs_accommodation')::boolean, false),
          needs_transport     = coalesce((v_item ->> 'needs_transport')::boolean, false),
          notes               = v_item ->> 'notes'
      where g.id = (v_item ->> 'id')::uuid
        and g.event_id = p_event_id
      returning g.id into v_id;

      if v_id is null then
        raise exception 'Nie znaleziono gościa z importu.' using errcode = 'PT404';
      end if;

      v_updated := v_updated + 1;
    end if;

    v_guest_ids := v_guest_ids || jsonb_build_object(v_item ->> 'key', v_id);
    v_id := null;
  end loop;

  -- guests: "od kogo" -----------------------------------------------------------
  for v_item in select * from jsonb_array_elements(p_guests)
  loop
    if v_item ->> 'inviter_key' is not null then
      if not v_guest_ids ? (v_item ->> 'inviter_key') then
        raise exception 'Nie znaleziono osoby zapraszającej z importu.' using errcode = '22023';
      end if;
      v_inviter_id := (v_guest_ids ->> (v_item ->> 'inviter_key'))::uuid;
    else
      v_inviter_id := (v_item ->> 'inviter_id')::uuid;
    end if;

    update public.guests g
    set invited_by_guest_id = v_inviter_id,
        invited_jointly     = coalesce((v_item ->> 'invited_jointly')::boolean, false)
    where g.id = (v_guest_ids ->> (v_item ->> 'key'))::uuid
      and (g.invited_by_guest_id is distinct from v_inviter_id
           or g.invited_jointly is distinct from coalesce((v_item ->> 'invited_jointly')::boolean, false));
  end loop;

  return jsonb_build_object('created', v_created, 'updated', v_updated, 'groups_created', v_groups);
end;
$$;

revoke execute on function public.import_guests(uuid, jsonb, jsonb) from public, anon;
grant  execute on function public.import_guests(uuid, jsonb, jsonb) to authenticated;
