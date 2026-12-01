-- Marks when Max and Mike settled up for an expense. A label only: the
-- profit split balance never reads it, so ticking it can't double-count.
-- Revert: alter table public.finance_expenses drop column settled_on;
alter table public.finance_expenses
  add column if not exists settled_on date;

-- Max's €600 cash payment on 30 Nov 2026 covered everything up to then.
update public.finance_expenses
  set settled_on = '2026-11-30'
  where paid_on is not null
    and expense_date <= '2026-11-30'
    and settled_on is null;
