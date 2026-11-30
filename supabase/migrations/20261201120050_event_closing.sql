-- =============================================================================
-- Closing an event.
--
--   * events.closed_at - set by the ADMIN of the event or the super admin
--     ("Zakończ wydarzenie"), cleared when the event is reopened. Only manual:
--     the event date does not close it.
--   * A closed event takes no attendance confirmations and no withdrawals
--     (request_attendance / withdraw_my_attendance,
--     20261201120100_attendance_requests). The rest of the event works as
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
-- get_event_page - body from 20261201110000_section_order.sql plus closed_at.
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
