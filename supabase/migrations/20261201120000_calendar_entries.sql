-- =============================================================================
-- Preparation calendar in the management panel (ADMIN only).
--
--   * calendar_entries - side events before the main one (buying rings, the
--     couple's photo session, a tasting...): a day, optional hours, place,
--     description and a "done" flag.
--   * Dates and hours have no time zone - they are local to the event, the
--     same way expenses.due_date is. The app exports them to Google Calendar
--     / .ics as Europe/Warsaw.
--   * expense_id - optional link to an expense of the same event (money
--     needed for the entry). The composite FK keeps the expense in the same
--     event; deleting the expense keeps the entry, without the link.
--   * Access as for expenses: ADMIN of the event (and platform admin through
--     has_event_role) for every operation, nobody else.
-- =============================================================================

create table public.calendar_entries (
  id          uuid        primary key default gen_random_uuid(),
  event_id    uuid        not null references public.events (id) on delete cascade,
  title       text        not null check (char_length(btrim(title)) between 1 and 120),
  entry_date  date        not null,
  -- null = the whole day; end_time only together with start_time
  start_time  time,
  end_time    time,
  location    text        check (location is null or char_length(location) <= 200),
  description text        check (description is null or char_length(description) <= 2000),
  expense_id  uuid,
  done        boolean     not null default false,
  created_by  uuid        default auth.uid() references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint calendar_entries_times check (
    (start_time is null and end_time is null)
    or (start_time is not null and (end_time is null or end_time > start_time))
  ),
  constraint calendar_entries_expense_fkey
    foreign key (event_id, expense_id)
    references public.expenses (event_id, id)
    on delete set null (expense_id)
);

create index calendar_entries_event_date_idx on public.calendar_entries (event_id, entry_date);
create index calendar_entries_expense_id_idx on public.calendar_entries (expense_id);

create trigger calendar_entries_set_updated_at
  before update on public.calendar_entries
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- RLS & grants
-- -----------------------------------------------------------------------------
alter table public.calendar_entries enable row level security;

revoke all on public.calendar_entries from anon, authenticated;
grant select, insert, update, delete on public.calendar_entries to authenticated;

create policy "Admins manage calendar entries"
on public.calendar_entries
for all
to authenticated
using      (public.has_event_role(event_id, array['ADMIN']::public.event_role[]))
with check (public.has_event_role(event_id, array['ADMIN']::public.event_role[]));
