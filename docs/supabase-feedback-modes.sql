-- Run before refreshing the explanation trigger, the manual override RPC,
-- and the oelm-admin Edge Function. Historical rows keep NULL because the
-- feedback shown by an earlier frontend was not recorded.

begin;

do $$
declare
  target_table text;
begin
  foreach target_table in array array[
    'login_credentials', 'sessions', 'emotion_predictions', 'manual_overrides',
    'logs', 'prediction_delivery_events'
  ] loop
    execute format(
      $sql$alter table public.%I add column if not exists feedback_mode text
        check (feedback_mode in ('standard', 'uncertainty', 'feature_importance', 'both'))$sql$,
      target_table
    );
  end loop;
end
$$;

commit;
