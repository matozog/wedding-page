-- =============================================================================
-- Companions - a guest's "osoba towarzysząca" linked to the guest they come
-- with, so the seating plan can keep the pair together.
--
--   * guests.companion_of_guest_id - the guest this person accompanies (same
--     event - composite FK; deleting that guest clears the link).
--   * Pairs only: a guest has at most one companion (unique index) and a
--     companion cannot have their own companion (trigger) - no chains.
--   * Access unchanged: the column is written through the existing guests
--     policies (ADMIN and EDITOR edit guests). The column counts as a guest
--     detail, so guests_set_details_updated_at covers it without changes.
--   * import_guests updates the columns it lists, so an XLSX import keeps the
--     links as they are.
-- =============================================================================

alter table public.guests
  add column companion_of_guest_id uuid,
  add constraint guests_companion_of_fkey
    foreign key (event_id, companion_of_guest_id)
    references public.guests (event_id, id)
    on delete set null (companion_of_guest_id),
  add constraint guests_not_companion_of_self
    check (companion_of_guest_id is null or companion_of_guest_id <> id);

-- one companion per guest
create unique index guests_companion_of_guest_id_key
  on public.guests (companion_of_guest_id)
  where companion_of_guest_id is not null;

-- No chains: the guest being accompanied cannot be a companion themselves,
-- and a guest who has a companion cannot become someone's companion. The
-- event lock serialises concurrent links (two rows changed in parallel could
-- otherwise pass both checks). Runs with the caller's rights (RLS applies -
-- whoever edits guests, ADMIN or EDITOR, sees the whole list).
create function public.guests_check_companion()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.companion_of_guest_id is null
     or (tg_op = 'UPDATE' and new.companion_of_guest_id is not distinct from old.companion_of_guest_id) then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('guest-companions:' || new.event_id::text, 0));

  if exists (
    select 1 from public.guests g
    where g.id = new.companion_of_guest_id
      and g.companion_of_guest_id is not null
  ) then
    raise exception 'Wskazana osoba sama jest osobą towarzyszącą.' using errcode = 'PT400';
  end if;

  if exists (
    select 1 from public.guests g
    where g.companion_of_guest_id = new.id
  ) then
    raise exception 'Ta osoba ma już swoją osobę towarzyszącą.' using errcode = 'PT400';
  end if;

  if exists (
    select 1 from public.guests g
    where g.companion_of_guest_id = new.companion_of_guest_id
      and g.id <> new.id
  ) then
    raise exception 'Wskazana osoba ma już osobę towarzyszącą.' using errcode = 'PT400';
  end if;

  return new;
end;
$$;

create trigger guests_check_companion
before insert or update of companion_of_guest_id on public.guests
for each row
execute function public.guests_check_companion();

revoke execute on function public.guests_check_companion() from public, anon, authenticated;
