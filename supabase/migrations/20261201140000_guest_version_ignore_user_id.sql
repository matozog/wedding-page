-- =============================================================================
-- guests.details_updated_at ignores user_id.
--
-- user_id (the account linked after attendance confirmation) is not edited in
-- the guest form - it changes through the attendance RPCs, the leave trigger
-- and withdraw_my_attendance (20261201120100_attendance_requests). Counting it
-- as a "detail" made an organiser editing the guest at the same time get a
-- false conflict, and the XLSX import flagged the guest as changed since the
-- export. A link that also changes attendance (assign_attendance,
-- withdraw_my_attendance) still raises the version through that column.
--
-- Body from 20261201100000_concurrency_checks.sql plus 'user_id' in the
-- ignored keys. Trigger and grants unchanged.
-- =============================================================================

create or replace function public.guests_set_details_updated_at()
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

revoke execute on function public.guests_set_details_updated_at() from public, anon, authenticated;
