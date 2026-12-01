-- =============================================================================
-- Event configuration for the event ADMIN.
--
-- Until now the whole event configuration (page sections, theme, page photos,
-- name / date, access code, guest sharing) was super admin only. From now on
-- the ADMIN of an event configures that event (the super admin still
-- configures every event: has_event_role() lets the platform admin through).
--
-- Stays super admin only: create_event, delete_event, list_events_admin,
-- list_event_members_admin (member e-mails), set_member_role via the panel
-- and set_start_theme (the start screen is not tied to an event).
--
-- EDITOR and GUEST still get PT403. Bodies are unchanged apart from the
-- permission check (copied from the latest definitions:
-- 20261125120000_event_page_config, 20261125110000_super_admin_events,
-- 20261126100000_event_invites, 20261126120000_theme_settings,
-- 20261127100100_shopping_list).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- require_event_admin - ADMIN of the event or the super admin, else PT403.
-- Internal helper (not exposed to clients), like require_platform_admin().
-- -----------------------------------------------------------------------------
create function public.require_event_admin(p_event_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null
     or p_event_id is null
     or not public.has_event_role(p_event_id, array['ADMIN']::public.event_role[]) then
    raise exception 'Brak uprawnień do konfiguracji wydarzenia.' using errcode = 'PT403';
  end if;
end;
$$;

revoke execute on function public.require_event_admin(uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- theme
-- -----------------------------------------------------------------------------
create or replace function public.set_event_theme(p_event_id uuid, p_theme text, p_colors jsonb default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_colors jsonb;
begin
  perform public.require_event_admin(p_event_id);

  if not public.is_theme_key(p_theme) then
    raise exception 'Nieznany motyw.' using errcode = 'PT400';
  end if;

  v_colors := public.clean_theme_colors(p_colors);

  update public.events e
  set theme = p_theme,
      theme_colors = v_colors
  where e.id = p_event_id;

  if not found then
    raise exception 'Nie znaleziono wydarzenia.' using errcode = 'PT404';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- sections
-- -----------------------------------------------------------------------------
create or replace function public.set_event_section_visibility(
  p_event_id uuid,
  p_section  public.event_section,
  p_visible  boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_event_admin(p_event_id);

  update public.event_sections s
  set is_visible = coalesce(p_visible, true)
  where s.event_id = p_event_id
    and s.section = p_section;

  if not found then
    raise exception 'Nie znaleziono wydarzenia.' using errcode = 'PT404';
  end if;
end;
$$;

create or replace function public.save_event_section(
  p_event_id uuid,
  p_section  public.event_section,
  p_content  jsonb,
  p_items    jsonb default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_event_admin(p_event_id);

  if p_content is null or jsonb_typeof(p_content) <> 'object' then
    raise exception 'Nieprawidłowa treść sekcji.' using errcode = 'PT400';
  end if;

  update public.event_sections s
  set nav_label     = public.clean_text(p_content ->> 'nav_label'),
      eyebrow       = public.clean_text(p_content ->> 'eyebrow'),
      title         = public.clean_text(p_content ->> 'title'),
      description   = public.clean_text(p_content ->> 'description'),
      content_title = public.clean_text(p_content ->> 'content_title'),
      content_body  = public.clean_text(p_content ->> 'content_body')
  where s.event_id = p_event_id
    and s.section = p_section;

  if not found then
    raise exception 'Nie znaleziono wydarzenia.' using errcode = 'PT404';
  end if;

  if p_items is null then
    return;
  end if;

  case p_section
    when 'schedule' then
      perform public.require_item_list(p_items, 30, 'punkty planu');
      delete from public.event_schedule_items i where i.event_id = p_event_id;
      insert into public.event_schedule_items (event_id, position, time_label, title, description)
      select p_event_id,
             (x.ord - 1)::integer,
             public.clean_text(x.item ->> 'time_label'),
             coalesce(public.clean_text(x.item ->> 'title'), ''),
             public.clean_text(x.item ->> 'description')
      from jsonb_array_elements(p_items) with ordinality as x (item, ord);

    when 'location' then
      perform public.require_item_list(p_items, 6, 'adresy');
      delete from public.event_locations l where l.event_id = p_event_id;
      insert into public.event_locations (event_id, position, label, name, address, show_map)
      select p_event_id,
             (x.ord - 1)::integer,
             public.clean_text(x.item ->> 'label'),
             coalesce(public.clean_text(x.item ->> 'name'), ''),
             coalesce(public.clean_text(x.item ->> 'address'), ''),
             coalesce((x.item ->> 'show_map')::boolean, true)
      from jsonb_array_elements(p_items) with ordinality as x (item, ord);

    when 'contact' then
      perform public.require_item_list(p_items, 6, 'kontakty');
      delete from public.event_contacts c where c.event_id = p_event_id;
      insert into public.event_contacts (event_id, position, label, name, email, phone)
      select p_event_id,
             (x.ord - 1)::integer,
             public.clean_text(x.item ->> 'label'),
             public.clean_text(x.item ->> 'name'),
             lower(public.clean_text(x.item ->> 'email')),
             public.clean_text(x.item ->> 'phone')
      from jsonb_array_elements(p_items) with ordinality as x (item, ord);

    when 'couple' then
      perform public.require_item_list(p_items, 4, 'informacje');
      delete from public.event_about_facts f where f.event_id = p_event_id;
      insert into public.event_about_facts (event_id, position, label, value)
      select p_event_id,
             (x.ord - 1)::integer,
             coalesce(public.clean_text(x.item ->> 'label'), ''),
             coalesce(public.clean_text(x.item ->> 'value'), '')
      from jsonb_array_elements(p_items) with ordinality as x (item, ord);

    else
      raise exception 'Ta sekcja nie ma listy pozycji.' using errcode = 'PT400';
  end case;
end;
$$;

create or replace function public.save_shopping_section(
  p_event_id uuid,
  p_content  jsonb,
  p_settings jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_event_admin(p_event_id);

  if p_settings is null or jsonb_typeof(p_settings) <> 'object' then
    raise exception 'Nieprawidłowe ustawienia listy.' using errcode = 'PT400';
  end if;

  -- texts (checks the event and the content object)
  perform public.save_event_section(p_event_id, 'shopping', p_content);

  insert into public.event_shopping_settings as st (event_id, show_note, show_quantity, show_author, allow_assign)
  values (
    p_event_id,
    coalesce((p_settings ->> 'show_note')::boolean, true),
    coalesce((p_settings ->> 'show_quantity')::boolean, false),
    coalesce((p_settings ->> 'show_author')::boolean, true),
    coalesce((p_settings ->> 'allow_assign')::boolean, true)
  )
  on conflict (event_id) do update
    set show_note     = coalesce((p_settings ->> 'show_note')::boolean, st.show_note),
        show_quantity = coalesce((p_settings ->> 'show_quantity')::boolean, st.show_quantity),
        show_author   = coalesce((p_settings ->> 'show_author')::boolean, st.show_author),
        allow_assign  = coalesce((p_settings ->> 'allow_assign')::boolean, st.allow_assign);
end;
$$;

-- -----------------------------------------------------------------------------
-- page photos ({event_id}/page/{file}; the table constraint keeps the path in
-- this event's page folder)
-- -----------------------------------------------------------------------------
create or replace function public.add_event_page_photo(
  p_event_id     uuid,
  p_section      public.event_section,
  p_storage_path text,
  p_alt_text     text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform public.require_event_admin(p_event_id);

  if p_section <> 'couple' then
    raise exception 'Ta sekcja nie ma zdjęć.' using errcode = 'PT400';
  end if;

  if not exists (select 1 from public.events e where e.id = p_event_id) then
    raise exception 'Nie znaleziono wydarzenia.' using errcode = 'PT404';
  end if;

  if (select count(*) from public.event_page_photos p
      where p.event_id = p_event_id and p.section = p_section) >= 10 then
    raise exception 'Maksymalnie 10 zdjęć w sekcji.' using errcode = 'PT400';
  end if;

  if not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'photos' and o.name = p_storage_path
  ) then
    raise exception 'Nie znaleziono pliku zdjęcia.' using errcode = 'PT400';
  end if;

  insert into public.event_page_photos (event_id, section, position, storage_path, alt_text)
  values (
    p_event_id,
    p_section,
    coalesce((select max(p.position) + 1 from public.event_page_photos p
              where p.event_id = p_event_id and p.section = p_section), 0),
    p_storage_path,
    public.clean_text(p_alt_text)
  )
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.save_event_page_photos(
  p_event_id uuid,
  p_section  public.event_section,
  p_items    jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_event_admin(p_event_id);
  perform public.require_item_list(p_items, 10, 'zdjęcia');

  -- Każde zdjęcie sekcji dokładnie raz: tyle samo pozycji co zdjęć i tyle
  -- samo różnych zdjęć sekcji wskazanych na liście (powtórzone lub obce id
  -- nie przejdą). Porównanie po tekście - błędne id to brak dopasowania.
  if (select count(*) from public.event_page_photos p
      where p.event_id = p_event_id and p.section = p_section)
     <> jsonb_array_length(p_items)
     or (select count(distinct p.id)
         from public.event_page_photos p
         join jsonb_array_elements(p_items) as x (item) on p.id::text = x.item ->> 'id'
         where p.event_id = p_event_id and p.section = p_section)
     <> jsonb_array_length(p_items) then
    raise exception 'Lista zdjęć jest nieaktualna - odśwież stronę.' using errcode = 'PT409';
  end if;

  update public.event_page_photos p
  set position = (x.ord - 1)::integer,
      alt_text = public.clean_text(x.item ->> 'alt_text')
  from jsonb_array_elements(p_items) with ordinality as x (item, ord)
  where p.id = (x.item ->> 'id')::uuid
    and p.event_id = p_event_id
    and p.section = p_section;
end;
$$;

-- The photo's event decides. A missing photo: PT404 for the super admin,
-- PT403 for everyone else (no hint whether the id exists).
create or replace function public.delete_event_page_photo(p_photo_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_id uuid;
  v_path     text;
begin
  select p.event_id into v_event_id
  from public.event_page_photos p
  where p.id = p_photo_id;

  if v_event_id is null then
    perform public.require_platform_admin();
    raise exception 'Nie znaleziono zdjęcia.' using errcode = 'PT404';
  end if;

  perform public.require_event_admin(v_event_id);

  delete from public.event_page_photos p
  where p.id = p_photo_id
  returning p.storage_path into v_path;

  if v_path is null then
    raise exception 'Nie znaleziono zdjęcia.' using errcode = 'PT404';
  end if;

  return v_path;
end;
$$;

-- -----------------------------------------------------------------------------
-- general settings: name / date, access code, guest sharing
-- -----------------------------------------------------------------------------
create or replace function public.update_event(
  p_event_id  uuid,
  p_name      text,
  p_starts_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  perform public.require_event_admin(p_event_id);

  v_name := public.require_event_name(p_name);

  update public.events e
  set name = v_name,
      starts_at = p_starts_at
  where e.id = p_event_id;

  if not found then
    raise exception 'Nie znaleziono wydarzenia.' using errcode = 'PT404';
  end if;
end;
$$;

-- A new code also revokes every invite link (a link works like the code).
create or replace function public.set_event_access_code(p_event_id uuid, p_access_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
begin
  perform public.require_event_admin(p_event_id);

  if not exists (select 1 from public.events e where e.id = p_event_id) then
    raise exception 'Nie znaleziono wydarzenia.' using errcode = 'PT404';
  end if;

  v_code := public.require_free_access_code(p_access_code, p_event_id);

  update public.events e
  set access_code_hash = extensions.crypt(v_code, extensions.gen_salt('bf'))
  where e.id = p_event_id;

  delete from public.event_invites i
  where i.event_id = p_event_id;
end;
$$;

create or replace function public.set_event_guest_sharing(p_event_id uuid, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_event_admin(p_event_id);

  if p_enabled is null then
    raise exception 'Nieprawidłowa wartość.' using errcode = 'PT400';
  end if;

  update public.events e
  set guest_sharing_enabled = p_enabled
  where e.id = p_event_id;

  if not found then
    raise exception 'Nie znaleziono wydarzenia.' using errcode = 'PT404';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Storage: page photos ({event_id}/page/{file}) - the ADMIN of that event or
-- the super admin. The restrictive policy still keeps EDITOR (who may delete
-- any guest photo file of the event) away from the page folder.
-- -----------------------------------------------------------------------------
drop policy "Super admin uploads event page photos" on storage.objects;
drop policy "Super admin deletes event page photos" on storage.objects;
drop policy "Only super admin touches the page folder" on storage.objects;

create policy "Event admins upload event page photos"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'photos'
  and split_part(name, '/', 2) = 'page'
  and public.storage_path_event_id(name) is not null
  and public.has_event_role(public.storage_path_event_id(name), array['ADMIN']::public.event_role[])
);

create policy "Event admins delete event page photos"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'photos'
  and split_part(name, '/', 2) = 'page'
  and public.storage_path_event_id(name) is not null
  and public.has_event_role(public.storage_path_event_id(name), array['ADMIN']::public.event_role[])
);

create policy "Only event admins touch the page folder"
on storage.objects
as restrictive
for delete
to authenticated
using (
  bucket_id <> 'photos'
  or split_part(name, '/', 2) <> 'page'
  or (
    public.storage_path_event_id(name) is not null
    and public.has_event_role(public.storage_path_event_id(name), array['ADMIN']::public.event_role[])
  )
);

-- =============================================================================
-- Page section order configurable per event.
--
--   * event_sections.position - order of the sections on the page and in the
--     menu. The footer always has the last position (it is not reorderable).
--     Existing events keep the order that was fixed in the app so far.
--   * set_event_section_order(event, sections[]) - the ADMIN of the event (or
--     the super admin) saves the whole order at once.
--   * get_event_page returns sections ordered by position (with position).
--
-- Unique (event_id, position) is DEFERRABLE INITIALLY DEFERRED - reordering
-- swaps positions inside one UPDATE.
-- =============================================================================

alter table public.event_sections
  add column position integer;

update public.event_sections s
set position = o.position
from (
  select s2.event_id,
         s2.section,
         (row_number() over (
            partition by s2.event_id
            -- the order the app rendered until now (footer last)
            order by array_position(
              array['gallery', 'couple', 'schedule', 'seating', 'shopping', 'location', 'contact', 'footer']
                ::public.event_section[],
              s2.section
            ) nulls last, s2.section
          ) - 1)::integer as position
  from public.event_sections s2
) o
where o.event_id = s.event_id
  and o.section = s.section;

alter table public.event_sections
  alter column position set not null,
  add constraint event_sections_position_check check (position >= 0),
  add constraint event_sections_position_key unique (event_id, position) deferrable initially deferred;

-- -----------------------------------------------------------------------------
-- attendance page section (enum value from 20261130100000_attendance_section_enum,
-- table and functions in 20261130100300_attendance_and_closed_events) -
-- existing events get it right before "Dojazd", hidden; new events through
-- insert_default_event_sections.
-- -----------------------------------------------------------------------------
update public.event_sections s
set position = s.position + 1
from public.event_sections l
where l.event_id = s.event_id
  and l.section = 'location'
  and s.position >= l.position
  and not exists (
    select 1 from public.event_sections a where a.event_id = s.event_id and a.section = 'attendance'
  );

insert into public.event_sections (event_id, section, position, is_visible, eyebrow, title, description, content_body)
select l.event_id, 'attendance', l.position - 1, false, 'Potwierdzenie', 'Będziesz z nami?',
       'Daj znać, że przyjdziesz. Organizatorzy potwierdzą Twoje zgłoszenie.',
       'Dziękujemy! Organizatorzy wkrótce potwierdzą Twoje zgłoszenie.'
from public.event_sections l
where l.section = 'location'
on conflict (event_id, section) do nothing;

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
    (p_event_id, 'location',   6, true,  'Jak dojechać',  'Dojazd',          null, null),
    (p_event_id, 'contact',    7, true,  'Kontakt',       'Masz pytania?',
     'W razie pytań dotyczących dojazdu lub programu - śmiało piszcie lub dzwońcie.', null),
    (p_event_id, 'footer',     8, true,  null,            null,              null,
     'Dziękujemy, że jesteście z nami.')
  on conflict (event_id, section) do nothing;

  insert into public.event_shopping_settings (event_id)
  values (p_event_id)
  on conflict do nothing;
$$;

-- -----------------------------------------------------------------------------
-- set_event_section_order - p_sections: every section of the event except the
-- footer, each exactly once, in the new order. The footer goes last.
-- SECURITY DEFINER like set_event_section_visibility: event_sections has no
-- write grants; require_event_admin() checks the caller for this event.
-- -----------------------------------------------------------------------------
create function public.set_event_section_order(
  p_event_id uuid,
  p_sections public.event_section[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  perform public.require_event_admin(p_event_id);

  if p_sections is null
     or array_position(p_sections, null) is not null
     or 'footer'::public.event_section = any (p_sections)
     or cardinality(p_sections) <> (select count(distinct x) from unnest(p_sections) as x) then
    raise exception 'Nieprawidłowa kolejność sekcji.' using errcode = 'PT400';
  end if;

  select count(*)
  into v_count
  from public.event_sections s
  where s.event_id = p_event_id
    and s.section <> 'footer';

  if v_count = 0 then
    raise exception 'Nie znaleziono wydarzenia.' using errcode = 'PT404';
  end if;

  -- the list must contain exactly the sections the event has
  if v_count <> cardinality(p_sections)
     or exists (
       select 1
       from public.event_sections s
       where s.event_id = p_event_id
         and s.section <> 'footer'
         and not (s.section = any (p_sections))
     ) then
    raise exception 'Nieprawidłowa kolejność sekcji.' using errcode = 'PT400';
  end if;

  update public.event_sections s
  set position = coalesce(array_position(p_sections, s.section) - 1, cardinality(p_sections))
  where s.event_id = p_event_id;
end;
$$;

revoke execute on function public.set_event_section_order(uuid, public.event_section[]) from public, anon;
grant  execute on function public.set_event_section_order(uuid, public.event_section[]) to authenticated;

-- =============================================================================
-- Closing an event.
--
--   * events.closed_at - set by the ADMIN of the event or the super admin
--     ("Zakończ wydarzenie"), cleared when the event is reopened. Only manual:
--     the event date does not close it.
--   * A closed event takes no attendance confirmations and no withdrawals
--     (request_attendance / withdraw_my_attendance,
--     20261130100300_attendance_and_closed_events). The rest of the event works as
--     before.
--   * get_event_page returns closed_at.
-- =============================================================================

alter table public.events
  add column closed_at timestamptz;

grant select (closed_at) on public.events to authenticated;

-- -----------------------------------------------------------------------------
-- set_event_closed - SECURITY DEFINER like set_event_theme: events has no
-- UPDATE grant; require_event_admin() checks the caller for this event.
-- Closing an already closed event keeps the original date.
-- -----------------------------------------------------------------------------
create function public.set_event_closed(p_event_id uuid, p_closed boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_event_admin(p_event_id);

  if p_closed is null then
    raise exception 'Nieprawidłowa wartość.' using errcode = 'PT400';
  end if;

  update public.events e
  set closed_at = case when p_closed then coalesce(e.closed_at, now()) end
  where e.id = p_event_id;

  if not found then
    raise exception 'Nie znaleziono wydarzenia.' using errcode = 'PT404';
  end if;
end;
$$;

revoke execute on function public.set_event_closed(uuid, boolean) from public, anon;
grant  execute on function public.set_event_closed(uuid, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- is_event_closed - internal helper for the attendance functions.
-- -----------------------------------------------------------------------------
create function public.is_event_closed(p_event_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((select e.closed_at is not null from public.events e where e.id = p_event_id), false);
$$;

revoke execute on function public.is_event_closed(uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- get_event_page - body from 20261126120000_theme_settings.sql, sections
-- ordered by position (returned with it), plus closed_at.
-- -----------------------------------------------------------------------------
create or replace function public.get_event_page(p_event_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'event', jsonb_build_object(
      'id', e.id, 'name', e.name, 'starts_at', e.starts_at, 'theme', e.theme,
      'theme_colors', e.theme_colors, 'guest_sharing_enabled', e.guest_sharing_enabled,
      'closed_at', e.closed_at
    ),
    'sections', coalesce((
      select jsonb_agg(jsonb_build_object(
               'section', s.section, 'position', s.position, 'is_visible', s.is_visible,
               'nav_label', s.nav_label, 'eyebrow', s.eyebrow, 'title', s.title,
               'description', s.description, 'content_title', s.content_title,
               'content_body', s.content_body
             ) order by s.position)
      from public.event_sections s
      where s.event_id = e.id
    ), '[]'::jsonb),
    'schedule', coalesce((
      select jsonb_agg(jsonb_build_object(
               'time_label', i.time_label, 'title', i.title, 'description', i.description
             ) order by i.position)
      from public.event_schedule_items i
      where i.event_id = e.id
    ), '[]'::jsonb),
    'locations', coalesce((
      select jsonb_agg(jsonb_build_object(
               'label', l.label, 'name', l.name, 'address', l.address, 'show_map', l.show_map
             ) order by l.position)
      from public.event_locations l
      where l.event_id = e.id
    ), '[]'::jsonb),
    'contacts', coalesce((
      select jsonb_agg(jsonb_build_object(
               'label', c.label, 'name', c.name, 'email', c.email, 'phone', c.phone
             ) order by c.position)
      from public.event_contacts c
      where c.event_id = e.id
    ), '[]'::jsonb),
    'facts', coalesce((
      select jsonb_agg(jsonb_build_object('label', f.label, 'value', f.value) order by f.position)
      from public.event_about_facts f
      where f.event_id = e.id
    ), '[]'::jsonb),
    'photos', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id, 'section', p.section, 'storage_path', p.storage_path, 'alt_text', p.alt_text
             ) order by p.section, p.position, p.created_at)
      from public.event_page_photos p
      where p.event_id = e.id
    ), '[]'::jsonb)
  )
  from public.events e
  where e.id = p_event_id;
$$;
