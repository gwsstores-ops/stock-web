-- New pallet IDs for pallets that come in without one: three letters and three
-- digits, handed out in order (ABD529, ABD532 ... ABD999, ABE222 ...). IDs with
-- an I, O, 1 or 0 in them are skipped as too easy to misread, and so is any ID
-- already on a pallet. One shared counter, so two people never get the same ID.
-- Rollback: 29_rollback_pallet_id_sequence.sql

create table pallet_id_sequence (
  id           int primary key default 1 check (id = 1),
  last_issued  text not null check (last_issued ~ '^[A-Z]{3}[0-9]{3}$'),
  updated_at   timestamptz not null default now()
);

-- Up to here was given out from the spreadsheet.
insert into pallet_id_sequence (last_issued) values ('ABD528');

alter table pallet_id_sequence enable row level security;

-- No policies: only the API routes touch it, through the service-role key.
grant select, insert, update, delete on public.pallet_id_sequence to service_role;

create or replace function next_pallet_id() returns text
language plpgsql as $$
declare
  current_id text;
  letters    int[];
  num        int;
  candidate  text;
  i          int;
begin
  -- Locks the counter until this transaction ends, so callers queue up.
  select last_issued into current_id from pallet_id_sequence where id = 1 for update;

  letters := array[ascii(substr(current_id, 1, 1)) - 65,
                   ascii(substr(current_id, 2, 1)) - 65,
                   ascii(substr(current_id, 3, 1)) - 65];
  num := substr(current_id, 4, 3)::int;

  loop
    num := num + 1;
    if num > 999 then
      num := 0;
      i := 3;
      loop
        letters[i] := letters[i] + 1;
        exit when letters[i] < 26;
        letters[i] := 0;
        i := i - 1;
        if i = 0 then
          raise exception 'Pallet IDs have run out (past ZZZ999)';
        end if;
      end loop;
    end if;

    candidate := chr(65 + letters[1]) || chr(65 + letters[2]) || chr(65 + letters[3])
                 || lpad(num::text, 3, '0');

    continue when candidate ~ '[IO01]';
    continue when exists (
      select 1 from pallet
      where upper(label) = candidate or upper(label) like candidate || ' %'
    );
    exit;
  end loop;

  update pallet_id_sequence set last_issued = candidate, updated_at = now() where id = 1;
  return candidate;
end;
$$;

grant execute on function next_pallet_id() to service_role;
