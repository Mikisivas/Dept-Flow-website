begin;

-- 1. Everyone already moved down the ladder goes back to "uncleared".
update compliance_statuses
   set state         = 'uncleared',
       pending_since = null,
       locked_at     = null
 where state in ('pending_verification', 'locked');

-- 2. The payment portal is always open. Dues are checked only at the permit.
create or replace function is_payment_open(
  p_student_id          uuid,
  p_academic_session_id uuid
)
returns boolean
language sql
stable
as $$
  select true;
$$;

-- 3. The nightly job keeps the forecast and alerts and stops locking.
create or replace function advance_compliance_states()
returns table (moved_to_pending integer, locked integer)
language plpgsql
as $$
begin
  perform compute_risk_predictions();
  perform send_risk_alerts();
  return query select 0, 0;
end;
$$;

commit;