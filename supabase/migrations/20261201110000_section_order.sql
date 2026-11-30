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
-- default sections for new events - same rows as 20261127100100_shopping_list
-- plus positions. Conflict target spelled out: a deferrable unique constraint
-- cannot be an ON CONFLICT arbiter.
-- -----------------------------------------------------------------------------
create or replace function public.insert_default_event_sections(p_event_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.event_sections (event_id, section, position, is_visible, eyebrow, title, description, content_body)
  values
    (p_event_id, 'gallery',  0, true,  'Wspomnienia',  'Galeria zdjęć',
     'Kliknij zdjęcie, aby je powiększyć. Dodawaj własne kadry przyciskiem w nagłówku.',
     'Bądź pierwszą osobą, która doda zdjęcie!'),
    (p_event_id, 'couple',   1, true,  'O nas',        null,              null, null),
    (p_event_id, 'schedule', 2, true,  'Informacje',   'Plan wydarzenia', null, null),
    -- content not configurable yet - hidden until it is
    (p_event_id, 'seating',  3, false, 'Informacje',   'Rozmieszczenie gości', null, null),
    -- hidden until the super admin turns it on
    (p_event_id, 'shopping', 4, false, null,           'Lista zakupów',
     'Dopisz, czego brakuje albo co przyniesiesz. Przypisz się do rzeczy, którą się zajmiesz.',
     'Lista jest pusta - dodaj pierwszą rzecz!'),
    (p_event_id, 'location', 5, true,  'Jak dojechać', 'Dojazd',          null, null),
    (p_event_id, 'contact',  6, true,  'Kontakt',      'Masz pytania?',
     'W razie pytań dotyczących dojazdu lub programu - śmiało piszcie lub dzwońcie.', null),
    (p_event_id, 'footer',   7, true,  null,           null,              null,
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

-- -----------------------------------------------------------------------------
-- get_event_page - body from 20261126120000_theme_settings.sql, sections
-- ordered by position and returned with it.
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
      'theme_colors', e.theme_colors, 'guest_sharing_enabled', e.guest_sharing_enabled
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
