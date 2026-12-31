-- News x Taiwan Stock Research Lab
-- Apply in a new Supabase project after reviewing the policies.
-- All timestamps are UTC timestamptz. Store source publication and ingestion times separately.

create extension if not exists pgcrypto;

create table if not exists public.news_events (
  id uuid primary key default gen_random_uuid(),
  source_id text not null,
  source_name text not null,
  external_id text,
  title text not null,
  url text not null,
  summary text,
  published_at timestamptz,
  fetched_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (source_id, external_id)
);

create table if not exists public.news_analyses (
  id uuid primary key default gen_random_uuid(),
  news_event_id uuid not null references public.news_events(id) on delete cascade,
  model_name text,
  prompt_version text,
  analyzed_at timestamptz not null default now(),
  analysis text not null,
  affected_industries text[] not null default '{}',
  affected_tickers text[] not null default '{}',
  direction text check (direction in ('positive','negative','mixed','unclear')),
  confidence numeric(5,4) check (confidence between 0 and 1),
  evidence jsonb not null default '[]'::jsonb
);

create table if not exists public.market_bars (
  id uuid primary key default gen_random_uuid(),
  ticker text not null,
  market text not null default 'TW',
  interval text not null default '1d',
  bar_time timestamptz not null,
  open numeric(18,4),
  high numeric(18,4),
  low numeric(18,4),
  close numeric(18,4),
  volume numeric(24,4),
  source text not null,
  fetched_at timestamptz not null default now(),
  unique (ticker, interval, bar_time, source)
);

create table if not exists public.simulation_portfolios (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null default '台股新聞研究模擬帳戶',
  initial_cash numeric(18,2) not null default 1000000 check (initial_cash >= 0),
  cash_balance numeric(18,2) not null default 1000000 check (cash_balance >= 0),
  currency text not null default 'TWD',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.simulation_trades (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.simulation_portfolios(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  ticker text not null,
  side text not null check (side in ('buy','sell')),
  quantity integer not null check (quantity > 0),
  price numeric(18,4) not null check (price > 0),
  fees numeric(18,2) not null default 0 check (fees >= 0),
  tax numeric(18,2) not null default 0 check (tax >= 0),
  decision_at timestamptz not null,
  executed_at timestamptz not null,
  reference_price_time timestamptz not null,
  rationale text,
  created_at timestamptz not null default now(),
  check (reference_price_time <= decision_at),
  check (executed_at >= decision_at)
);

create table if not exists public.daily_reports (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  report_date date not null,
  generated_at timestamptz not null default now(),
  content jsonb not null,
  unique (owner_id, report_date)
);

create index if not exists news_events_published_at_idx on public.news_events (published_at desc);
create index if not exists news_analyses_event_idx on public.news_analyses (news_event_id);
create index if not exists market_bars_ticker_time_idx on public.market_bars (ticker, bar_time desc);
create index if not exists simulation_trades_portfolio_time_idx on public.simulation_trades (portfolio_id, executed_at desc);

alter table public.news_events enable row level security;
alter table public.news_analyses enable row level security;
alter table public.market_bars enable row level security;
alter table public.simulation_portfolios enable row level security;
alter table public.simulation_trades enable row level security;
alter table public.daily_reports enable row level security;

-- Public reference data is readable; ingestion writes should use a server-side service role only.
drop policy if exists "Public can read news events" on public.news_events;
create policy "Public can read news events" on public.news_events for select using (true);
drop policy if exists "Public can read news analyses" on public.news_analyses;
create policy "Public can read news analyses" on public.news_analyses for select using (true);
drop policy if exists "Public can read market bars" on public.market_bars;
create policy "Public can read market bars" on public.market_bars for select using (true);

drop policy if exists "Users read own portfolios" on public.simulation_portfolios;
create policy "Users read own portfolios" on public.simulation_portfolios for select to authenticated using (auth.uid() = owner_id);
drop policy if exists "Users create own portfolios" on public.simulation_portfolios;
create policy "Users create own portfolios" on public.simulation_portfolios for insert to authenticated with check (auth.uid() = owner_id);
drop policy if exists "Users update own portfolios" on public.simulation_portfolios;
create policy "Users update own portfolios" on public.simulation_portfolios for update to authenticated using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

drop policy if exists "Users read own trades" on public.simulation_trades;
create policy "Users read own trades" on public.simulation_trades for select to authenticated using (auth.uid() = owner_id);
drop policy if exists "Users create own trades" on public.simulation_trades;
create policy "Users create own trades" on public.simulation_trades for insert to authenticated with check (auth.uid() = owner_id);
drop policy if exists "Users read own reports" on public.daily_reports;
create policy "Users read own reports" on public.daily_reports for select to authenticated using (auth.uid() = owner_id);
drop policy if exists "Users create own reports" on public.daily_reports;
create policy "Users create own reports" on public.daily_reports for insert to authenticated with check (auth.uid() = owner_id);

-- Important: trade cash/position validation must be implemented in a database transaction/RPC
-- before enabling real multi-user use. This schema alone does not enforce portfolio accounting.
