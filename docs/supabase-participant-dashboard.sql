-- Apply after supabase-feedback-modes.sql and before deploying oelm-admin.
-- A service-only transaction keeps previous overrides active if a save fails.
create or replace function public.save_oelm_manual_override(p_session_id text, p_payload jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  target public.sessions%rowtype;
  edit public.manual_overrides%rowtype;
begin
  select * into strict target from public.sessions
  where session_id::text = p_session_id
  for update;
  if target.status is distinct from 'active' then
    raise exception 'SESSION_LOCKED';
  end if;

  edit := pg_catalog.jsonb_populate_record(
    null::public.manual_overrides, p_payload || jsonb_build_object('session_id', target.session_id)
  );
  update public.manual_overrides
  set status = false
  where session_id = edit.session_id
    and participant_id = target.participant_id
    and cohort_id = target.cohort_id
    and pause_and_reflect_number is not distinct from edit.pause_and_reflect_number
    and bucket_label = edit.bucket_label
    and label_col = edit.label_col
    and status = true;

  insert into public.manual_overrides (
    session_id, participant_id, cohort_id, pause_and_reflect_number, bucket_label,
    label_col, level_percentages, original_predictions, is_major_change,
    is_minor_change, words_edited, justification, overridden_at, status, feedback_mode
  ) values (
    edit.session_id, target.participant_id, target.cohort_id, edit.pause_and_reflect_number, edit.bucket_label,
    edit.label_col, edit.level_percentages, edit.original_predictions, edit.is_major_change,
    edit.is_minor_change, edit.words_edited, edit.justification, now(), true,
    case
      when target.feedback_mode is null or target.feedback_mode in ('standard', 'uncertainty', 'feature_importance') then target.feedback_mode
      else 'standard'
    end
  );
end;
$$;

revoke all on function public.save_oelm_manual_override(text, jsonb) from public, anon, authenticated;
grant execute on function public.save_oelm_manual_override(text, jsonb) to service_role;
