-- Telling a student about progress as well as decay.
--
-- Until now send_risk_alerts() only ever spoke when a student was in Watch or
-- Critical, and it decided whether to speak by comparing the student's level
-- with the last WARNING it had sent. Safe was never written down. Two things
-- followed from that:
--
--   1. A student who climbed to Safe was told nothing. The system said when
--      things got worse and stayed quiet when they got better.
--   2. A student warned about Watch who recovered to Safe and then fell back
--      into Watch was never warned the second time, because the last thing on
--      record was still "Watch".
--
-- This migration changes the function so that every change of level after the
-- first forecast is recorded, and says something useful about each one:
--
--   Safe or none  -> Watch / Critical   warning, exactly as before
--   Critical      -> Watch              "you are improving"        in-app + push
--   Watch/Critical-> Safe               "you are back on track"    in-app + push
--   Any level, nothing left to attend   "your eligibility is
--   (the student stays at 75% even       secured"  once per course  in-app + push
--   if every remaining lecture is
--   missed)
--
-- The progress messages cost nothing: they go by in-app and Web Push only,
-- never WhatsApp or SMS. A student whose very first forecast is already Safe
-- hears nothing, because nothing has changed. A student who is secured is not
-- sent a "no buffer left" warning afterwards: they cannot lose eligibility.
--
-- risk_alerts_sent stays the single record of what the student was last told.
-- It now also holds 'safe' and 'secured' rows, which is what lets a relapse
-- count as new information.

-- Two more stages are legal in the history. 'safe' marks the move to Safe;
-- 'secured' marks the one-off message that eligibility cannot now be lost.
alter table risk_alerts_sent
  drop constraint risk_alerts_sent_stage_check;

alter table risk_alerts_sent
  add constraint risk_alerts_sent_stage_check
  check (
    stage is null
    or stage in ('watch', 'critical', 'critical_no_slack', 'critical_unreachable', 'safe', 'secured')
  );

comment on column risk_alerts_sent.stage is
  'How bad the position was when this was recorded, or how good: watch, one of three critical stages, safe (the student moved up to Safe), or secured (eligibility can no longer be lost). Null on rows written before stages existed; those read as their tier.';

-- A secured Watch student has already been told, so the Watch that follows must
-- not read as a worse stage than the secured row before it.
create or replace function risk_alert_stage_rank(p_stage text)
returns integer
language sql
immutable
as $$
  select case p_stage
    when 'watch' then 1
    when 'secured' then 1
    when 'critical' then 2
    when 'critical_no_slack' then 3
    when 'critical_unreachable' then 4
    else 0
  end;
$$;

create or replace function send_risk_alerts()
returns integer
language plpgsql
as $$
declare
  v_row        record;
  v_sent       integer := 0;
  v_note       uuid;
  v_title      text;
  v_body       text;
  v_link       text;
  v_channels   notification_channel[];
  v_remaining  integer;
  v_reachable  boolean;
  v_blocked    boolean;
  v_stage      text;
begin
  for v_row in
    select
      rp.*,
      c.code as course_code,
      last.tier  as last_tier,
      last.stage as last_stage,
      exists (
        select 1 from risk_alerts_sent done
        where done.student_id = rp.student_id
          and done.course_id = rp.course_id
          and done.stage = 'secured'
      ) as already_secured
    from risk_predictions rp
    join courses c on c.id = rp.course_id
    join students s on s.id = rp.student_id
    left join lateral (
      select prev.tier, coalesce(prev.stage, prev.tier::text) as stage
      from risk_alerts_sent prev
      where prev.student_id = rp.student_id
        and prev.course_id = rp.course_id
      order by prev.sent_at desc
      limit 1
    ) last on true
    where s.status <> 'deactivated'
  loop
    v_remaining := v_row.lectures_expected - v_row.lectures_held;
    v_link := '/courses/' || replace(v_row.course_code, ' ', '-');

    -- ------------------------------------------------------------------------
    -- Eligibility secured. Nothing left to attend, and lectures still to come:
    -- the student stays at or above 75% even if every one of them is missed.
    -- Told once per course, whatever level they are in.
    -- ------------------------------------------------------------------------
    if v_row.must_attend = 0 and v_remaining > 0 and not v_row.already_secured then
      v_title := format('%s: your eligibility is secured', v_row.course_code);
      v_body := format(
        '%s is projected to finish at %s%%. You have already attended enough lectures to reach 75%%, so you stay eligible even if you miss all %s remaining lectures.',
        v_row.course_code,
        trim(to_char(v_row.predicted_pct, '990D9')),
        v_remaining
      );

      v_note := queue_notification(
        v_row.student_id,
        'risk_nudge',
        v_title,
        v_body,
        v_link,
        array['in_app', 'web_push']::notification_channel[]
      );

      insert into risk_alerts_sent (student_id, course_id, tier, stage, predicted_pct, notification_id, sent_at)
      values (v_row.student_id, v_row.course_id, v_row.tier, 'secured', v_row.predicted_pct, v_note, clock_timestamp());

      v_sent := v_sent + 1;
      continue;
    end if;

    -- ------------------------------------------------------------------------
    -- Safe. The student is only told when they have climbed here from a level
    -- they were warned about. A first forecast that is already Safe, or a
    -- student who is still Safe, changes nothing and says nothing.
    -- ------------------------------------------------------------------------
    if v_row.tier = 'safe' then
      if v_row.last_tier in ('watch', 'critical') then
        v_title := format('%s: you are back on track', v_row.course_code);
        v_body := format(
          '%s is projected to finish at %s%%, safely above the 75%% line. You can miss %s of the %s remaining lectures and still reach 75%%. Keep going.',
          v_row.course_code,
          trim(to_char(v_row.predicted_pct, '990D9')),
          v_row.can_still_miss,
          v_remaining
        );

        v_note := queue_notification(
          v_row.student_id,
          'risk_nudge',
          v_title,
          v_body,
          v_link,
          array['in_app', 'web_push']::notification_channel[]
        );

        insert into risk_alerts_sent (student_id, course_id, tier, stage, predicted_pct, notification_id, sent_at)
        values (v_row.student_id, v_row.course_id, 'safe', 'safe', v_row.predicted_pct, v_note, clock_timestamp());

        v_sent := v_sent + 1;
      end if;

      continue;
    end if;

    -- A secured student cannot lose eligibility, so a "no buffer left" warning
    -- would be wrong. They were told when they got there.
    if v_row.must_attend = 0 and v_remaining > 0 then
      continue;
    end if;

    -- ------------------------------------------------------------------------
    -- Critical to Watch: an improvement, not a warning.
    -- ------------------------------------------------------------------------
    if v_row.tier = 'watch' and v_row.last_tier = 'critical' then
      v_title := format('%s: you are improving', v_row.course_code);
      v_body := format(
        '%s is projected to finish at %s%%, back above the 75%% line. You can miss %s more lectures before there is no room left. Keep going.',
        v_row.course_code,
        trim(to_char(v_row.predicted_pct, '990D9')),
        v_row.can_still_miss
      );

      v_note := queue_notification(
        v_row.student_id,
        'risk_nudge',
        v_title,
        v_body,
        v_link,
        array['in_app', 'web_push']::notification_channel[]
      );

      insert into risk_alerts_sent (student_id, course_id, tier, stage, predicted_pct, notification_id, sent_at)
      values (v_row.student_id, v_row.course_id, 'watch', 'watch', v_row.predicted_pct, v_note, clock_timestamp());

      v_sent := v_sent + 1;
      continue;
    end if;

    -- ------------------------------------------------------------------------
    -- Watch or Critical: the warning, exactly as it was.
    -- ------------------------------------------------------------------------
    v_reachable := lectures_needed(v_row.student_id, v_row.course_id) <= v_remaining;
    v_stage     := risk_alert_stage(v_row.tier, v_reachable, v_row.can_still_miss);

    -- Same tier: silent, unless a Critical student has moved to a worse stage.
    -- That move is the final warning the SMS was held back for, and skipping
    -- it is the bug the final-warning migration exists to remove.
    if v_row.last_tier is not distinct from v_row.tier
       and risk_alert_stage_rank(v_stage) <= risk_alert_stage_rank(v_row.last_stage) then
      continue;
    end if;

    v_blocked := attendance_eligibility(v_row.student_id, v_row.course_id) = 'not_registered';

    if v_row.tier = 'critical' then
      v_channels := array['in_app', 'web_push', 'whatsapp']::notification_channel[];

      if not v_reachable then
        v_channels := v_channels || 'sms'::notification_channel;

        v_title := format('%s: 75%% is no longer reachable', v_row.course_code);
        v_body := format(
          '%s is projected to finish at %s%%. Even attending all %s remaining lectures finishes below 75%%. Attendance alone cannot fix this now — speak to the department office about a dispute.',
          v_row.course_code,
          trim(to_char(v_row.predicted_pct, '990D9')),
          v_remaining
        );

      elsif v_row.can_still_miss = 0 then
        v_channels := v_channels || 'sms'::notification_channel;

        v_title := format('%s: you must attend every remaining lecture', v_row.course_code);
        v_body := format(
          '%s is projected to finish at %s%%. You have %s lectures left and need every one of them to reach 75%%. Missing one more makes you ineligible for the exam.',
          v_row.course_code,
          trim(to_char(v_row.predicted_pct, '990D9')),
          v_remaining
        );

      else
        v_title := format('%s: you are on course to miss the 75%% mark', v_row.course_code);
        v_body := format(
          '%s is projected to finish at %s%%. Attend %s of the %s lectures left and you reach 75%%. You can miss %s.',
          v_row.course_code,
          trim(to_char(v_row.predicted_pct, '990D9')),
          v_row.must_attend,
          v_remaining,
          v_row.can_still_miss
        );
      end if;
    else
      v_channels := array['in_app', 'web_push']::notification_channel[];
      v_title := format('%s: no buffer left', v_row.course_code);
      v_body := format(
        '%s is projected to finish at %s%%, which is just above the 75%% line. You can miss %s more lectures — after that there is no room left.',
        v_row.course_code,
        trim(to_char(v_row.predicted_pct, '990D9')),
        v_row.can_still_miss
      );
    end if;

    if v_blocked then
      v_title := format('%s: register before you attend', v_row.course_code);
      v_body := format(
        'You are not registered for this semester, so %s attendance cannot be recorded — the code on the board is refused when you enter it. Confirm your registration and it starts counting from that moment. Until then every %s lecture held is recorded as an absence, which is why the projection reads %s%%.',
        v_row.course_code,
        v_row.course_code,
        trim(to_char(v_row.predicted_pct, '990D9'))
      );
      v_link := '/courses/register';
    end if;

    v_note := queue_notification(
      v_row.student_id,
      'attendance_warning',
      v_title,
      v_body,
      v_link,
      v_channels
    );

    -- clock_timestamp(), not the column default now(): now() is fixed for the
    -- whole transaction, so two alerts written in one transaction would tie on
    -- sent_at and "the latest alert" above would be whichever row came first.
    insert into risk_alerts_sent (student_id, course_id, tier, stage, predicted_pct, notification_id, sent_at)
    values (v_row.student_id, v_row.course_id, v_row.tier, v_stage, v_row.predicted_pct, v_note, clock_timestamp());

    v_sent := v_sent + 1;
  end loop;

  return v_sent;
end;
$$;

comment on function send_risk_alerts() is
  'Warns on a worse level, tells a student when they improve, and tells them once when eligibility is secured. Every change of level after the first forecast is recorded in risk_alerts_sent, so a relapse after a recovery is new information. Progress messages go by in-app and Web Push only.';