-- =============================================================================
-- Concurrent edits: detect a conflict on save instead of "last write wins".
--
--   * guests.details_updated_at - changes only when a field edited in the
--     guest form changes (not on seating: table_id / seat_number, not on the
--     account link: user_id). The client saves with
--     `.eq('details_updated_at', <value it edited>)` - 0 rows means somebody
--     changed the guest in the meantime. Seating a guest does not cause false
--     conflicts for someone editing the same guest on the list.
--   * import_guests - an updated row may carry expected_details_updated_at;
--     a mismatch rolls the whole import back (PT409). Rows without it (older
--     clients) are not checked.
--   * seating_rooms.layout_version - raised by every layout save and plan
--     import (not by publishing). save_seating_layout gets
--     p_expected_version; a mismatch raises PT409 and saves nothing (null =
--     no check, older clients). get_seating_plan returns layout_version.
--
-- Security and grants as in import_guests / import_seating_plan below and
-- 20261125140000_seating_landmark_order.sql.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- guests.details_updated_at
-- -----------------------------------------------------------------------------
alter table public.guests
  add column details_updated_at timestamptz not null default now();

-- Every column except the technical ones, the seat and the linked account
-- counts as "details", so a column added later is covered without touching
-- this function. user_id changes through the attendance RPCs, the leave
-- trigger and withdraw_my_attendance (20261130100300_attendance_and_closed_events),
-- not in the guest form - counting it gave organisers false conflicts and the
-- XLSX import flagged the guest as changed. A link that also changes
-- attendance still raises the version through that column.
create function public.guests_set_details_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.details_updated_at := now();
  elsif (to_jsonb(new) - array['updated_at', 'details_updated_at', 'table_id', 'seat_number', 'user_id'])
        is distinct from
        (to_jsonb(old) - array['updated_at', 'details_updated_at', 'table_id', 'seat_number', 'user_id']) then
    new.details_updated_at := now();
  else
    -- not settable by clients
    new.details_updated_at := old.details_updated_at;
  end if;

  return new;
end;
$$;

-- "zz" - runs after the other BEFORE triggers (alphabetical order), so it sees
-- the row as they left it.
create trigger zz_guests_set_details_updated_at
before insert or update on public.guests
for each row execute function public.guests_set_details_updated_at();

revoke execute on function public.guests_set_details_updated_at() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- seating_rooms.layout_version (no room row = version 0)
-- -----------------------------------------------------------------------------
alter table public.seating_rooms
  add column layout_version integer not null default 0 check (layout_version >= 0);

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

  -- versions -----------------------------------------------------------------
  -- Every guest with expected_details_updated_at is checked before any write:
  -- writes of this import change other guests' versions too (an inviter that
  -- loses the flag releases its invitees - guests_release_invitees), so a
  -- check inside the loop below would report this import's own change as a
  -- conflict. The rows are locked first, so nobody changes them between the
  -- check and the update.
  perform 1
  from public.guests g
  where g.event_id = p_event_id
    and g.id in (
      select (x.item ->> 'id')::uuid
      from jsonb_array_elements(p_guests) as x (item)
      where x.item ->> 'id' is not null
        and x.item ->> 'expected_details_updated_at' is not null
    )
  for update;

  if exists (
    select 1
    from jsonb_array_elements(p_guests) as x (item)
    join public.guests g
      on g.id = (x.item ->> 'id')::uuid
     and g.event_id = p_event_id
    where x.item ->> 'id' is not null
      and x.item ->> 'expected_details_updated_at' is not null
      and g.details_updated_at <> (x.item ->> 'expected_details_updated_at')::timestamptz
  ) then
    raise exception 'Lista gości zmieniła się w trakcie importu. Wczytaj plik ponownie.' using errcode = 'PT409';
  end if;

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
      -- version already checked above ("versions")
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

-- -----------------------------------------------------------------------------
-- save_seating_layout - new p_expected_version (signature change: the old
-- overload is dropped, otherwise named-argument calls would be ambiguous)
-- -----------------------------------------------------------------------------
drop function public.save_seating_layout(uuid, jsonb, jsonb, jsonb, boolean);

create function public.save_seating_layout(
  p_event_id  uuid,
  p_room      jsonb,
  p_tables    jsonb,
  p_landmarks jsonb,
  p_dry_run   boolean default false,
  p_expected_version integer default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_table     jsonb;
  v_id        uuid;
  v_ids       uuid[] := '{}';
  v_unseated  jsonb;
  v_version   integer;
begin
  if not public.has_event_role(p_event_id, array['ADMIN', 'EDITOR']::public.event_role[]) then
    raise exception 'Brak uprawnień do planu sali.' using errcode = 'PT403';
  end if;

  if jsonb_typeof(p_tables) <> 'array' or jsonb_typeof(p_landmarks) <> 'array'
     or jsonb_typeof(p_room) <> 'object' then
    raise exception 'Nieprawidłowe dane planu.' using errcode = '22023';
  end if;

  if jsonb_array_length(p_tables) > 100 then
    raise exception 'Plan może mieć najwyżej 100 stołów.' using errcode = '22023';
  end if;

  if jsonb_array_length(p_landmarks) > 30 then
    raise exception 'Plan może mieć najwyżej 30 elementów tła.' using errcode = '22023';
  end if;

  -- one layout save / seat change per event at a time
  perform pg_advisory_xact_lock(hashtextextended('seating:' || p_event_id::text, 0));

  -- somebody saved the layout since the caller loaded it (checked under the
  -- lock above, also in a dry run - no point asking about a stale draft)
  select coalesce((select r.layout_version from public.seating_rooms r where r.event_id = p_event_id), 0)
  into v_version;

  if p_expected_version is not null and p_expected_version <> v_version then
    raise exception 'Ktoś zmienił plan sali w międzyczasie.' using errcode = 'PT409';
  end if;

  -- guests who lose their seat
  select coalesce(jsonb_agg(jsonb_build_object(
           'guest_id',   g.id,
           'guest_name', coalesce(nullif(btrim(concat_ws(' ', g.first_name, g.last_name)), ''), 'Osoba towarzysząca'),
           'table_name', t.name
         ) order by t.name, g.seat_number), '[]'::jsonb)
  into v_unseated
  from public.guests g
  join public.seating_tables t on t.id = g.table_id
  left join lateral (
    select (e ->> 'capacity')::integer as capacity
    from jsonb_array_elements(p_tables) e
    where e ->> 'id' = t.id::text
    limit 1
  ) kept on true
  where t.event_id = p_event_id
    and (kept.capacity is null or g.seat_number > kept.capacity);

  if p_dry_run then
    return jsonb_build_object('unseated', v_unseated, 'table_ids', '[]'::jsonb);
  end if;

  update public.guests g
  set table_id = null
  where g.event_id = p_event_id
    and g.id in (select (u ->> 'guest_id')::uuid from jsonb_array_elements(v_unseated) u);

  -- room
  v_version := v_version + 1;

  insert into public.seating_rooms (event_id, width, height, layout_version)
  values (p_event_id, (p_room ->> 'width')::integer, (p_room ->> 'height')::integer, v_version)
  on conflict (event_id) do update
  set width = excluded.width, height = excluded.height, layout_version = excluded.layout_version;

  -- tables: delete the missing ones, update / insert the rest
  delete from public.seating_tables t
  where t.event_id = p_event_id
    and not exists (
      select 1 from jsonb_array_elements(p_tables) e where e ->> 'id' = t.id::text
    );

  for v_table in select * from jsonb_array_elements(p_tables)
  loop
    if v_table ->> 'id' is null then
      insert into public.seating_tables (event_id, name, shape, capacity, x, y, rotation, seat_config)
      values (
        p_event_id,
        btrim(v_table ->> 'name'),
        (v_table ->> 'shape')::public.seating_table_shape,
        (v_table ->> 'capacity')::integer,
        (v_table ->> 'x')::numeric,
        (v_table ->> 'y')::numeric,
        (v_table ->> 'rotation')::numeric,
        coalesce(v_table -> 'seat_config', '{}'::jsonb)
      )
      returning id into v_id;
    else
      update public.seating_tables t
      set name        = btrim(v_table ->> 'name'),
          shape       = (v_table ->> 'shape')::public.seating_table_shape,
          capacity    = (v_table ->> 'capacity')::integer,
          x           = (v_table ->> 'x')::numeric,
          y           = (v_table ->> 'y')::numeric,
          rotation    = (v_table ->> 'rotation')::numeric,
          seat_config = coalesce(v_table -> 'seat_config', '{}'::jsonb)
      where t.id = (v_table ->> 'id')::uuid
        and t.event_id = p_event_id
      returning t.id into v_id;

      if v_id is null then
        raise exception 'Nie znaleziono stołu.' using errcode = 'PT404';
      end if;
    end if;

    v_ids := v_ids || v_id;
    v_id := null;
  end loop;

  -- landmarks
  delete from public.seating_landmarks l where l.event_id = p_event_id;

  insert into public.seating_landmarks (event_id, label, x, y, width, height, rotation, position)
  select
    p_event_id,
    btrim(e.value ->> 'label'),
    (e.value ->> 'x')::numeric,
    (e.value ->> 'y')::numeric,
    (e.value ->> 'width')::numeric,
    (e.value ->> 'height')::numeric,
    coalesce((e.value ->> 'rotation')::numeric, 0),
    (e.ordinality - 1)::integer
  from jsonb_array_elements(p_landmarks) with ordinality as e (value, ordinality);

  return jsonb_build_object('unseated', v_unseated, 'table_ids', to_jsonb(v_ids), 'layout_version', v_version);
end;
$$;

revoke execute on function public.save_seating_layout(uuid, jsonb, jsonb, jsonb, boolean, integer) from public, anon;
grant  execute on function public.save_seating_layout(uuid, jsonb, jsonb, jsonb, boolean, integer) to authenticated;

-- =============================================================================
-- Seating plan import (restoring a JSON backup from the editor).
--
-- Replaces the whole plan of the event in one transaction: all seats are
-- freed, tables and landmarks are recreated from the file (new ids), the room
-- size is overwritten and the seats from the file are assigned again.
--
--   p_room       { width, height }
--   p_tables     [{ id, name, shape, capacity, x, y, rotation, seat_config }]
--                id = the table's id in the file (any text key)
--   p_landmarks  [{ label, x, y, width, height, rotation }]   (order kept)
--   p_seats      [{ table_id, seat_number, guest_id }]        table_id = file key
--
-- Seats are skipped (counted in "skipped"), not errors, when the guest is not
-- in this event (deleted since the backup, or a file from another event - the
-- panel then sends no seats at all), the table key is unknown, the seat number
-- is out of range, or the seat / guest was already used by an earlier entry.
-- The published flag stays as it is.
--
-- SECURITY INVOKER like save_seating_layout(): ADMIN and EDITOR (RLS on
-- seating_* and guests). Limits as in save_seating_layout(); the rest
-- (names, shapes, capacity, room size) is enforced by the table constraints.
-- =============================================================================

create function public.import_seating_plan(
  p_event_id  uuid,
  p_room      jsonb,
  p_tables    jsonb,
  p_landmarks jsonb,
  p_seats     jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_table     jsonb;
  v_seat      jsonb;
  v_id        uuid;
  v_table_ids jsonb := '{}'::jsonb;
  v_capacity  integer;
  v_guest_id  uuid;
  v_seat_no   integer;
  v_seated    integer := 0;
  v_skipped   integer := 0;
begin
  if p_event_id is null
     or not public.has_event_role(p_event_id, array['ADMIN', 'EDITOR']::public.event_role[]) then
    raise exception 'Brak uprawnień do planu sali.' using errcode = 'PT403';
  end if;

  if jsonb_typeof(p_room) is distinct from 'object'
     or jsonb_typeof(p_tables) is distinct from 'array'
     or jsonb_typeof(p_landmarks) is distinct from 'array'
     or jsonb_typeof(p_seats) is distinct from 'array' then
    raise exception 'Nieprawidłowe dane planu.' using errcode = '22023';
  end if;

  if jsonb_array_length(p_tables) > 100 then
    raise exception 'Plan może mieć najwyżej 100 stołów.' using errcode = '22023';
  end if;

  if jsonb_array_length(p_landmarks) > 30 then
    raise exception 'Plan może mieć najwyżej 30 elementów tła.' using errcode = '22023';
  end if;

  if jsonb_array_length(p_seats) > 6000 then
    raise exception 'Za dużo miejsc w pliku.' using errcode = '22023';
  end if;

  -- same lock as save_seating_layout / assign_seat
  perform pg_advisory_xact_lock(hashtextextended('seating:' || p_event_id::text, 0));

  -- free all seats, drop the old layout
  update public.guests g
  set table_id = null, seat_number = null
  where g.event_id = p_event_id
    and g.table_id is not null;

  delete from public.seating_tables t where t.event_id = p_event_id;
  delete from public.seating_landmarks l where l.event_id = p_event_id;

  -- room (a restored backup is a new layout version)
  insert into public.seating_rooms (event_id, width, height, layout_version)
  values (p_event_id, (p_room ->> 'width')::integer, (p_room ->> 'height')::integer, 1)
  on conflict (event_id) do update
  set width = excluded.width, height = excluded.height,
      layout_version = public.seating_rooms.layout_version + 1;

  -- tables
  for v_table in select * from jsonb_array_elements(p_tables)
  loop
    if coalesce(v_table ->> 'id', '') = '' or v_table_ids ? (v_table ->> 'id') then
      raise exception 'Nieprawidłowy identyfikator stołu w pliku.' using errcode = '22023';
    end if;

    insert into public.seating_tables (event_id, name, shape, capacity, x, y, rotation, seat_config)
    values (
      p_event_id,
      btrim(v_table ->> 'name'),
      (v_table ->> 'shape')::public.seating_table_shape,
      (v_table ->> 'capacity')::integer,
      (v_table ->> 'x')::numeric,
      (v_table ->> 'y')::numeric,
      coalesce((v_table ->> 'rotation')::numeric, 0),
      case when jsonb_typeof(v_table -> 'seat_config') = 'object' then v_table -> 'seat_config' else '{}'::jsonb end
    )
    returning id into v_id;

    v_table_ids := v_table_ids || jsonb_build_object(
      v_table ->> 'id',
      jsonb_build_object('id', v_id, 'capacity', (v_table ->> 'capacity')::integer)
    );
  end loop;

  -- landmarks
  insert into public.seating_landmarks (event_id, label, x, y, width, height, rotation, position)
  select
    p_event_id,
    btrim(e.value ->> 'label'),
    (e.value ->> 'x')::numeric,
    (e.value ->> 'y')::numeric,
    (e.value ->> 'width')::numeric,
    (e.value ->> 'height')::numeric,
    coalesce((e.value ->> 'rotation')::numeric, 0),
    (e.ordinality - 1)::integer
  from jsonb_array_elements(p_landmarks) with ordinality as e (value, ordinality);

  -- seats
  for v_seat in select * from jsonb_array_elements(p_seats)
  loop
    v_id := null;
    v_guest_id := null;
    v_seat_no := null;

    if jsonb_typeof(v_seat) = 'object' and v_table_ids ? (v_seat ->> 'table_id') then
      v_id := (v_table_ids -> (v_seat ->> 'table_id') ->> 'id')::uuid;
      v_capacity := (v_table_ids -> (v_seat ->> 'table_id') ->> 'capacity')::integer;
    end if;

    if v_seat ->> 'seat_number' ~ '^[0-9]{1,4}$' then
      v_seat_no := (v_seat ->> 'seat_number')::integer;
    end if;

    if v_seat ->> 'guest_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_guest_id := (v_seat ->> 'guest_id')::uuid;
    end if;

    if v_id is null or v_guest_id is null or v_seat_no is null
       or v_seat_no < 1 or v_seat_no > v_capacity
       or exists (select 1 from public.guests g where g.table_id = v_id and g.seat_number = v_seat_no) then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    update public.guests g
    set table_id = v_id, seat_number = v_seat_no
    where g.id = v_guest_id
      and g.event_id = p_event_id
      and g.table_id is null
    returning g.id into v_guest_id;

    if found then
      v_seated := v_seated + 1;
    else
      v_skipped := v_skipped + 1;
    end if;
  end loop;

  return jsonb_build_object('seated', v_seated, 'skipped', v_skipped);
end;
$$;

revoke execute on function public.import_seating_plan(uuid, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant  execute on function public.import_seating_plan(uuid, jsonb, jsonb, jsonb, jsonb) to authenticated;

-- -----------------------------------------------------------------------------
-- get_seating_plan - returns layout_version
-- -----------------------------------------------------------------------------
create or replace function public.get_seating_plan(p_event_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_room      public.seating_rooms;
  v_organizer boolean;
begin
  if not public.is_event_member(p_event_id) then
    raise exception 'Brak dostępu do wydarzenia.' using errcode = 'PT403';
  end if;

  v_organizer := public.has_event_role(p_event_id, array['ADMIN', 'EDITOR']::public.event_role[]);

  select r.* into v_room from public.seating_rooms r where r.event_id = p_event_id;

  if not v_organizer and not coalesce(v_room.is_published, false) then
    return null;
  end if;

  return jsonb_build_object(
    'is_published', coalesce(v_room.is_published, false),
    'layout_version', coalesce(v_room.layout_version, 0),
    'room', jsonb_build_object(
      'width',  coalesce(v_room.width, 2000),
      'height', coalesce(v_room.height, 1200)
    ),
    'tables', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'name', t.name, 'shape', t.shape, 'capacity', t.capacity,
               'x', t.x, 'y', t.y, 'rotation', t.rotation, 'seat_config', t.seat_config
             ) order by t.name)
      from public.seating_tables t
      where t.event_id = p_event_id
    ), '[]'::jsonb),
    'landmarks', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', l.id, 'label', l.label, 'x', l.x, 'y', l.y,
               'width', l.width, 'height', l.height, 'rotation', l.rotation
             ) order by l.position, l.created_at, l.id)
      from public.seating_landmarks l
      where l.event_id = p_event_id
    ), '[]'::jsonb),
    'seats', coalesce((
      select jsonb_agg(jsonb_build_object(
               'table_id', g.table_id,
               'seat_number', g.seat_number,
               'guest_id', g.id,
               'guest_name', coalesce(nullif(btrim(concat_ws(' ', g.first_name, g.last_name)), ''), 'Osoba towarzysząca')
             ) order by g.table_id, g.seat_number)
      from public.guests g
      where g.event_id = p_event_id
        and g.table_id is not null
        and g.seat_number is not null
    ), '[]'::jsonb)
  );
end;
$$;
