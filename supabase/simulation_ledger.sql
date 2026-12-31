-- Atomic paper-trading ledger extension.
-- Review and apply after the base schema.sql. No real orders are ever sent.

create table if not exists public.simulation_positions (
  portfolio_id uuid not null references public.simulation_portfolios(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  ticker text not null,
  quantity bigint not null default 0 check (quantity >= 0),
  average_cost numeric(18,4) not null default 0 check (average_cost >= 0),
  updated_at timestamptz not null default now(),
  primary key (portfolio_id, ticker)
);

alter table public.simulation_positions enable row level security;
drop policy if exists "Users read own positions" on public.simulation_positions;
create policy "Users read own positions" on public.simulation_positions
  for select to authenticated using (auth.uid() = owner_id);
drop policy if exists "Users create own positions" on public.simulation_positions;
create policy "Users create own positions" on public.simulation_positions
  for insert to authenticated with check (auth.uid() = owner_id);
drop policy if exists "Users update own positions" on public.simulation_positions;
create policy "Users update own positions" on public.simulation_positions
  for update to authenticated using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

create or replace function public.record_simulation_trade(
  p_portfolio_id uuid,
  p_ticker text,
  p_side text,
  p_quantity bigint,
  p_price numeric,
  p_fees numeric default 0,
  p_tax numeric default 0,
  p_decision_at timestamptz default now(),
  p_executed_at timestamptz default now(),
  p_reference_price_time timestamptz default now(),
  p_rationale text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_owner uuid := auth.uid();
  v_portfolio public.simulation_portfolios%rowtype;
  v_position public.simulation_positions%rowtype;
  v_gross numeric(18,2);
  v_total numeric(18,2);
  v_new_qty bigint;
  v_new_avg numeric(18,4);
begin
  if v_owner is null then raise exception 'Authentication required'; end if;
  if p_ticker is null or length(trim(p_ticker)) = 0 then raise exception 'Ticker is required'; end if;
  if p_side is null or p_side not in ('buy', 'sell') then raise exception 'Side must be buy or sell'; end if;
  if p_quantity is null or p_quantity <= 0 or p_quantity > 2147483647 then raise exception 'Quantity must be between 1 and 2147483647'; end if;
  if p_price is null or p_price <= 0 then raise exception 'Price must be positive'; end if;
  if coalesce(p_fees, 0) < 0 or coalesce(p_tax, 0) < 0 then raise exception 'Fees and tax cannot be negative'; end if;
  if p_decision_at is null or p_executed_at is null or p_reference_price_time is null then
    raise exception 'Decision, execution, and reference-price timestamps are required';
  end if;
  if p_reference_price_time > p_decision_at then raise exception 'Look-ahead bias: reference price is later than decision time'; end if;
  if p_executed_at < p_decision_at then raise exception 'Execution cannot precede decision time'; end if;

  select * into v_portfolio
  from public.simulation_portfolios
  where id = p_portfolio_id and owner_id = v_owner
  for update;
  if not found then raise exception 'Portfolio not found'; end if;

  v_gross := round(p_quantity * p_price, 2);
  v_total := v_gross + coalesce(p_fees, 0) + coalesce(p_tax, 0);

  select * into v_position
  from public.simulation_positions
  where portfolio_id = p_portfolio_id and ticker = trim(p_ticker)
  for update;

  if p_side = 'buy' then
    if v_portfolio.cash_balance < v_total then raise exception 'Insufficient cash'; end if;
    v_new_qty := coalesce(v_position.quantity, 0) + p_quantity;
    v_new_avg := case
      when v_new_qty = 0 then 0
      else round(((coalesce(v_position.quantity, 0) * coalesce(v_position.average_cost, 0)) + v_gross + coalesce(p_fees, 0) + coalesce(p_tax, 0)) / v_new_qty, 4)
    end;

    insert into public.simulation_positions(portfolio_id, owner_id, ticker, quantity, average_cost, updated_at)
    values (p_portfolio_id, v_owner, trim(p_ticker), v_new_qty, v_new_avg, now())
    on conflict (portfolio_id, ticker) do update
      set quantity = excluded.quantity, average_cost = excluded.average_cost, updated_at = now();

    update public.simulation_portfolios
      set cash_balance = cash_balance - v_total, updated_at = now()
      where id = p_portfolio_id;
  else
    if not found or v_position.quantity < p_quantity then raise exception 'Insufficient shares'; end if;
    v_new_qty := v_position.quantity - p_quantity;
    update public.simulation_positions
      set quantity = v_new_qty,
          average_cost = case when v_new_qty = 0 then 0 else average_cost end,
          updated_at = now()
      where portfolio_id = p_portfolio_id and ticker = trim(p_ticker);

    update public.simulation_portfolios
      set cash_balance = cash_balance + v_gross - coalesce(p_fees, 0) - coalesce(p_tax, 0),
          updated_at = now()
      where id = p_portfolio_id;
  end if;

  insert into public.simulation_trades(
    portfolio_id, owner_id, ticker, side, quantity, price, fees, tax,
    decision_at, executed_at, reference_price_time, rationale
  ) values (
    p_portfolio_id, v_owner, trim(p_ticker), p_side, p_quantity, p_price,
    coalesce(p_fees, 0), coalesce(p_tax, 0),
    p_decision_at, p_executed_at, p_reference_price_time, p_rationale
  );

  return jsonb_build_object(
    'ok', true,
    'ticker', trim(p_ticker),
    'side', p_side,
    'quantity', p_quantity,
    'gross_value', v_gross,
    'fees', coalesce(p_fees, 0),
    'tax', coalesce(p_tax, 0),
    'cash_balance', (select cash_balance from public.simulation_portfolios where id = p_portfolio_id),
    'position_quantity', v_new_qty
  );
end;
$$;

revoke all on function public.record_simulation_trade(uuid,text,text,bigint,numeric,numeric,numeric,timestamptz,timestamptz,timestamptz,text) from public, anon;
grant execute on function public.record_simulation_trade(uuid,text,text,bigint,numeric,numeric,numeric,timestamptz,timestamptz,timestamptz,text) to authenticated;
