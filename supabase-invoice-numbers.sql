-- Run once in the project's Supabase SQL Editor. Re-running does not reset numbers.
create table if not exists public.jcm_invoice_counter (
  id integer primary key check (id = 1),
  last_number bigint not null check (last_number >= 0)
);

insert into public.jcm_invoice_counter (id, last_number)
values (1, 0)
on conflict (id) do nothing;

alter table public.jcm_invoice_counter enable row level security;
revoke all on public.jcm_invoice_counter from public, anon, authenticated;

create or replace function public.jcm_reserve_invoice_numbers(requested_count integer)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  first_number bigint;
begin
  if auth.uid() is null or coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'Admin' then
    raise exception 'Only administrators can reserve invoice numbers';
  end if;
  if requested_count is null or requested_count < 1 or requested_count > 1000 then
    raise exception 'Invoice batch size must be between 1 and 1000';
  end if;
  update public.jcm_invoice_counter
  set last_number = last_number + requested_count
  where id = 1
  returning last_number - requested_count + 1 into first_number;
  if first_number is null then
    raise exception 'Invoice counter is not initialized';
  end if;
  return first_number;
end;
$$;

revoke all on function public.jcm_reserve_invoice_numbers(integer) from public, anon;
grant execute on function public.jcm_reserve_invoice_numbers(integer) to authenticated;
