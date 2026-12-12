-- Lets the video editor record what AI neon streaks (fal.ai Kling O1 edit) cost,
-- so they count towards the $3 per-reel budget.
-- Revert: delete from public.video_ai_costs where operation = 'neon';
--   then restore the check with ('plan', 'animate', 'plates').
alter table public.video_ai_costs drop constraint if exists video_ai_costs_operation_check;
alter table public.video_ai_costs add constraint video_ai_costs_operation_check
  check (operation in ('plan', 'animate', 'plates', 'neon'));
