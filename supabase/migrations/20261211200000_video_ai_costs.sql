-- Records what each AI step of the video editor cost, so the editor can show
-- the spend per reel and per month and enforce the per-reel budget.
-- Revert: drop table public.video_ai_costs;
create table if not exists public.video_ai_costs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  reel_id uuid not null,
  operation text not null check (operation in ('plan', 'animate', 'plates')),
  amount_usd numeric(10, 4) not null check (amount_usd >= 0),
  created_at timestamptz not null default now()
);

create index if not exists video_ai_costs_user_created_idx on public.video_ai_costs (user_id, created_at desc);
create index if not exists video_ai_costs_reel_idx on public.video_ai_costs (reel_id);

alter table public.video_ai_costs enable row level security;

create policy "Admins can read their video AI costs"
on public.video_ai_costs for select to authenticated
using (
  user_id = (select auth.uid())
  and (select public.has_role(auth.uid(), 'admin'::public.app_role))
);

create policy "Admins can record their video AI costs"
on public.video_ai_costs for insert to authenticated
with check (
  user_id = (select auth.uid())
  and (select public.has_role(auth.uid(), 'admin'::public.app_role))
);
