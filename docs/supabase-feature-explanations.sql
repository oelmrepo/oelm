-- OELM asynchronous per-emotion feature explanations
-- Apply after supabase-feedback-modes.sql and before starting shap_worker.py.
-- Explicitly enabled and legacy unassigned predictions enqueue one job in the
-- same transaction as insert, including writes from the previous Edge Function.

begin;

create extension if not exists pgmq;

do $$
begin
  if not exists (
    select 1
      from pgmq.list_queues()
     where queue_name = 'shap_explanations'
  ) then
    perform pgmq.create('shap_explanations');
  end if;
end
$$;

create table if not exists public.prediction_explanations (
  request_id text not null,
  emotion text not null check (
    emotion in ('Boredom', 'Engagement', 'Confusion', 'Frustration')
  ),
  session_id uuid not null,
  participant_id text,
  cohort_id text,
  predicted_at timestamptz not null,
  model_version text not null,
  feature_schema text not null,
  explainer_version text,
  status text not null default 'pending' check (
    status in ('pending', 'processing', 'ready', 'failed')
  ),
  predicted_label smallint check (predicted_label in (0, 1)),
  base_value double precision,
  output_margin double precision,
  feature_contributions jsonb,
  top_features jsonb,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  last_error text,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (request_id, emotion),
  foreign key (request_id)
    references public.emotion_predictions (request_id)
    on delete cascade
);

create index if not exists prediction_explanations_session_time_idx
  on public.prediction_explanations (session_id, predicted_at, emotion);

create index if not exists prediction_explanations_status_idx
  on public.prediction_explanations (status, updated_at);

-- Explanation rows are returned through the authenticated oelm-admin Edge
-- Function. Neither students nor anonymous browser code can query them.
alter table public.prediction_explanations enable row level security;
revoke all on table public.prediction_explanations from anon, authenticated;
grant select on table public.prediction_explanations to service_role;

create schema if not exists oelm_private;
revoke all on schema oelm_private from public, anon, authenticated;

create or replace function oelm_private.enqueue_prediction_explanation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pgmq
as $$
declare
  target_emotion text;
begin
  -- Old or malformed rows must not create jobs that can never be explained.
  if new.request_id is null or new.raw_data is null then
    return new;
  end if;

  foreach target_emotion in array array[
    'Boredom', 'Engagement', 'Confusion', 'Frustration'
  ] loop
    insert into public.prediction_explanations (
      request_id,
      emotion,
      session_id,
      participant_id,
      cohort_id,
      predicted_at,
      model_version,
      feature_schema,
      status
    ) values (
      new.request_id,
      target_emotion,
      new.session_id,
      new.participant_id,
      new.cohort_id,
      coalesce(new.predicted_at, now()),
      new.model_version,
      '52-blendshapes-x-mean-std-min-max-median',
      'pending'
    ) on conflict (request_id, emotion) do nothing;
  end loop;

  perform pgmq.send(
    'shap_explanations',
    jsonb_build_object(
      'request_id', new.request_id,
      'model_version', new.model_version
    )
  );
  return new;
end;
$$;

revoke all on function oelm_private.enqueue_prediction_explanation() from public;
revoke all on function oelm_private.enqueue_prediction_explanation() from anon, authenticated;

drop trigger if exists enqueue_prediction_explanation
  on public.emotion_predictions;

create trigger enqueue_prediction_explanation
after insert on public.emotion_predictions
for each row when (new.feedback_mode = 'feature_importance' or new.feedback_mode is null)
execute function oelm_private.enqueue_prediction_explanation();

commit;

-- Verification after applying:
-- select * from pgmq.metrics('shap_explanations');
-- select status, emotion, count(*)
--   from public.prediction_explanations
--  group by status, emotion
--  order by emotion, status;
