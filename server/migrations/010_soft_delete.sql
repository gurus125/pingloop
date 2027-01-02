-- 010: soft delete with undo for loops. Deleted loops stop sending immediately, disappear from
-- every list, can be restored for 30 days, then are purged by the retention job.
alter table public.followups
  add column deleted_at timestamptz,
  add column pre_delete jsonb;             -- {status, status_reason, next_run_at, completed_at} to restore exactly
create index followups_deleted_idx on public.followups (user_id, deleted_at) where deleted_at is not null;
