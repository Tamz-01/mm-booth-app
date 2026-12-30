-- MM booth app: database structure and access rules.
-- Run once in Supabase > SQL Editor. It holds no prices, PINs or sales data.
--
-- How access is protected:
--   * All tables live in the schema "mm", which is NOT reachable from the internet.
--   * The web page can only call the mm_* functions at the bottom of this file.
--   * Every function checks the sign-in token and works out the booth from it,
--     so one booth can never ask for another booth's data.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create schema if not exists mm;
revoke all on schema mm from public;

-- ---------------------------------------------------------------- tables

create table if not exists mm.items (
  no            int primary key,
  name_en       text not null,
  name_lo       text not null,
  case_en       text not null default 'Carton',
  case_lo       text not null default 'ແກັດ',
  single_en     text not null default 'Can',
  single_lo     text not null default 'ກະປ໋ອງ',
  per_case      int  not null check (per_case > 0),
  big_lo        text,                       -- optional third unit, e.g. ice ຖັງ
  big_singles   int check (big_singles > 0),
  price         numeric not null default 0 check (price >= 0),
  refund        numeric not null default 0 check (refund >= 0), -- paid back when returned
  returnable    boolean not null default false,                 -- chairs
  active        boolean not null default true
);

create table if not exists mm.places (
  code          text primary key,
  name_en       text not null,
  kind          text not null check (kind in ('booth','free','store')),
  person        text not null default '',
  pin_hash      text,
  fails         int not null default 0,
  locked_until  timestamptz
);

create table if not exists mm.days (
  day   date primary key,
  open  boolean not null default false      -- booths may only write on open days
);

create table if not exists mm.sessions (
  token_hash  text primary key,
  place       text not null references mm.places(code),
  created_at  timestamptz not null default now()
);

-- One row per stock movement. Quantities are kept as typed (qty + unit).
create table if not exists mm.movements (
  id          uuid primary key,             -- made on the phone: sending twice saves once
  day         date not null references mm.days(day),
  movement    text not null check (movement in ('Receive','Issue','Return','Damaged')),
  place       text not null references mm.places(code),
  round       int check (round between 1 and 99),
  item_no     int not null references mm.items(no),
  qty         int not null check (qty between 0 and 1000000),
  unit        text not null check (unit in ('Case','Single','Big')),
  person      text not null default '',
  note        text not null default '',
  form        text not null default '',
  voided      boolean not null default false,
  created_by  text not null,
  created_at  timestamptz not null default now()
);

-- Every submission is a new version. Older versions are never changed.
create table if not exists mm.closings (
  id          uuid primary key,
  booth       text not null references mm.places(code),
  day         date not null references mm.days(day),
  version     int  not null,
  person      text not null default '',
  note        text not null default '',
  created_by  text not null,
  created_at  timestamptz not null default now(),
  unique (booth, day, version)
);

create table if not exists mm.closing_lines (
  closing_id   uuid not null references mm.closings(id) on delete cascade,
  item_no      int  not null references mm.items(no),
  sold_cases   int check (sold_cases   between 0 and 1000000),
  sold_singles int check (sold_singles between 0 and 1000000),
  left_cases   int check (left_cases   between 0 and 1000000),
  left_singles int check (left_singles between 0 and 1000000),
  damaged      int not null default 0 check (damaged between 0 and 1000000),
  free         int not null default 0 check (free between 0 and 1000000),
  back         int not null default 0 check (back between 0 and 1000000), -- chairs brought back
  sold_calc    boolean not null default false,  -- "sold" was calculated by the app
  note         text not null default '',
  primary key (closing_id, item_no)
);

-- Opening stock a booth has counted or confirmed. Null = the booth does not know.
create table if not exists mm.openings (
  id          uuid primary key,
  booth       text not null references mm.places(code),
  day         date not null references mm.days(day),
  version     int  not null,
  person      text not null default '',
  created_by  text not null,
  created_at  timestamptz not null default now(),
  unique (booth, day, version)
);

create table if not exists mm.opening_lines (
  opening_id  uuid not null references mm.openings(id) on delete cascade,
  item_no     int  not null references mm.items(no),
  cases       int check (cases   between 0 and 1000000),
  singles     int check (singles between 0 and 1000000),
  primary key (opening_id, item_no)
);

create table if not exists mm.audit (
  id      bigint generated always as identity primary key,
  at      timestamptz not null default now(),
  who     text not null,
  what    text not null,
  ref     text not null default '',
  old     jsonb,
  new     jsonb
);

alter table mm.items         enable row level security;
alter table mm.places        enable row level security;
alter table mm.days          enable row level security;
alter table mm.sessions      enable row level security;
alter table mm.movements     enable row level security;
alter table mm.closings      enable row level security;
alter table mm.closing_lines enable row level security;
alter table mm.openings      enable row level security;
alter table mm.opening_lines enable row level security;
alter table mm.audit         enable row level security;

insert into mm.places(code, name_en, kind) values
  ('A','Booth A','booth'), ('B','Booth B','booth'), ('C','Booth C','booth'),
  ('D','Booth D','booth'), ('E','Booth E','booth'), ('F','Booth F','booth'),
  ('ZBC','Zone B+C','free'), ('VOL','Volunteers','free'),
  ('STORE','Main store','store')
on conflict do nothing;

-- ---------------------------------------------------------------- helpers

create or replace function mm.token_hash(t text) returns text
language sql immutable set search_path = '' as
$$ select encode(extensions.digest(coalesce(t,''), 'sha256'), 'hex') $$;

-- Booth code for a booth token, 'STORE' for the admin token, null if not signed in.
create or replace function mm.who(t text) returns text
language sql stable set search_path = '' as
$$ select place from mm.sessions
   where token_hash = mm.token_hash(t) and created_at > now() - interval '30 days' $$;

create or replace function mm.booth_of(t text) returns text
language sql stable set search_path = '' as
$$ select p.code from mm.places p where p.code = mm.who(t) and p.kind = 'booth' $$;

create or replace function mm.is_admin(t text) returns boolean
language sql stable set search_path = '' as
$$ select coalesce(mm.who(t) = 'STORE', false) $$;

create or replace function mm.day_open(d date) returns boolean
language sql stable set search_path = '' as
$$ select coalesce((select open from mm.days where day = d), false) $$;

create or replace function mm.singles(p_item int, p_qty int, p_unit text) returns int
language sql stable set search_path = '' as
$$ select p_qty * case p_unit when 'Case' then per_case
                              when 'Big'  then coalesce(big_singles, per_case)
                              else 1 end
   from mm.items where no = p_item $$;

-- Current closing (highest version) as json, or null.
create or replace function mm.closing_json(c mm.closings) returns jsonb
language sql stable set search_path = '' as
$$ select jsonb_build_object('id', c.id, 'booth', c.booth, 'day', c.day, 'version', c.version,
     'person', c.person, 'note', c.note, 'by', c.created_by, 'at', c.created_at,
     'lines', coalesce((select jsonb_agg(to_jsonb(l) - 'closing_id' order by l.item_no)
                        from mm.closing_lines l where l.closing_id = c.id), '[]'::jsonb)) $$;

create or replace function mm.opening_json(o mm.openings) returns jsonb
language sql stable set search_path = '' as
$$ select jsonb_build_object('id', o.id, 'booth', o.booth, 'day', o.day, 'version', o.version,
     'person', o.person, 'by', o.created_by, 'at', o.created_at,
     'lines', coalesce((select jsonb_agg(to_jsonb(l) - 'opening_id' order by l.item_no)
                        from mm.opening_lines l where l.opening_id = o.id), '[]'::jsonb)) $$;

-- What a booth has on hand for a day, per item, in singles.
-- opening is null when nobody knows it (shown as "not counted", never as 0).
-- Order of trust: opening confirmed for that day, else what was left at the
-- last closing before it, else 0 when the booth never had the item.
create or replace function mm.balance(p_booth text, p_day date)
returns table(item_no int, opening int, received int, returned int, held boolean)
language sql stable set search_path = '' as
$$
  with op as (
    select id from mm.openings where booth = p_booth and day = p_day
    order by version desc limit 1
  ), cl as (
    select id, day from mm.closings where booth = p_booth and day < p_day
    order by day desc, version desc limit 1
  ), mv as (
    select m.item_no, m.day, m.movement, mm.singles(m.item_no, m.qty, m.unit) as s
    from mm.movements m
    where m.place = p_booth and not m.voided and m.day <= p_day
  ), base as (
    select i.no, i.per_case, i.returnable,
      ol.item_no is not null as has_ol, ol.cases * i.per_case + ol.singles as ol_s,
      ll.item_no is not null as has_ll, ll.left_cases * i.per_case + ll.left_singles as ll_s,
      -- stock that moved after the last closing but before this day
      coalesce((select sum(case mv.movement when 'Issue' then s else -s end) from mv
                where mv.item_no = i.no and mv.day < p_day
                  and mv.day > coalesce((select day from cl), date '1900-01-01')), 0)::int as carried,
      coalesce((select sum(s) from mv where mv.item_no = i.no and mv.day = p_day and movement = 'Issue'), 0)::int as rec,
      coalesce((select sum(s) from mv where mv.item_no = i.no and mv.day = p_day and movement <> 'Issue'), 0)::int as ret,
      exists (select 1 from mv where mv.item_no = i.no and mv.movement = 'Issue') as ever
    from mm.items i
    left join mm.opening_lines ol on ol.item_no = i.no and ol.opening_id = (select id from op)
    left join mm.closing_lines ll on ll.item_no = i.no and ll.closing_id = (select id from cl)
  ), o as (
    select no, rec, ret, ever, returnable,
      case when has_ol then ol_s
           when has_ll then ll_s + carried
           else carried end as opening
    from base
  )
  select no, opening, rec, ret,
         (opening is null or opening <> 0 or rec <> 0 or ret <> 0 or (returnable and ever))
  from o
$$;

-- ---------------------------------------------------------------- sign-in

create or replace function public.mm_login(p_place text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as
$$
declare p mm.places; t text;
begin
  -- the row lock makes guesses for one booth wait for each other
  select * into p from mm.places where code = p_place and kind in ('booth','store') for update;
  if not found or p.pin_hash is null then
    return jsonb_build_object('ok', false, 'error', 'no_pin');
  end if;
  if p.locked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'locked',
      'seconds', ceil(extract(epoch from p.locked_until - now())));
  end if;
  if p.pin_hash <> extensions.crypt(coalesce(p_pin,''), p.pin_hash) then
    update mm.places set
      fails = case when fails + 1 >= 8 then 0 else fails + 1 end,
      locked_until = case when fails + 1 >= 8 then now() + interval '5 minutes' end
      where code = p.code;
    return jsonb_build_object('ok', false, 'error', 'wrong_pin');
  end if;
  update mm.places set fails = 0, locked_until = null where code = p.code;
  t := encode(extensions.gen_random_bytes(24), 'hex');
  insert into mm.sessions(token_hash, place) values (mm.token_hash(t), p.code);
  return jsonb_build_object('ok', true, 'token', t, 'place', p.code);
end $$;

create or replace function public.mm_logout(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as
$$ begin
  delete from mm.sessions where token_hash = mm.token_hash(p_token);
  return jsonb_build_object('ok', true);
end $$;

-- Run from the SQL Editor only (not callable from the web page).
create or replace function mm.set_admin_password(p text) returns text
language plpgsql set search_path = '' as
$$ begin
  if length(p) < 10 then return 'NOT SAVED: use at least 10 characters.'; end if;
  update mm.places set pin_hash = extensions.crypt(p, extensions.gen_salt('bf', 10)),
    fails = 0, locked_until = null where code = 'STORE';
  delete from mm.sessions where place = 'STORE';
  return 'Saved. You can now sign in on admin.html.';
end $$;

-- One-time link for choosing Tam's password on admin.html#setup=<code>.
-- Make a new code in the SQL Editor:  select mm.new_setup_code();
create table if not exists mm.setup (
  code_hash  text primary key,
  expires    timestamptz not null
);
alter table mm.setup enable row level security;

create or replace function mm.new_setup_code() returns text
language plpgsql set search_path = '' as
$$
declare c text := encode(extensions.gen_random_bytes(16), 'hex');
begin
  delete from mm.setup where code_hash is not null;   -- only the newest link works
  insert into mm.setup values (mm.token_hash(c), now() + interval '24 hours');
  return c;
end $$;

create or replace function public.mm_setup_password(p_code text, p_password text) returns jsonb
language plpgsql security definer set search_path = '' as
$$
begin
  perform 1 from mm.setup where code_hash = mm.token_hash(p_code) and expires > now() for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'setup_used'); end if;
  if length(coalesce(p_password, '')) < 10 then
    return jsonb_build_object('ok', false, 'error', 'short');
  end if;
  perform mm.set_admin_password(p_password);
  -- Supabase refuses a DELETE without WHERE when it comes from the web page
  delete from mm.setup where code_hash is not null;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- booth functions

create or replace function public.mm_booth_state(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as
$$
declare b text := mm.booth_of(p_token);
begin
  if b is null then return jsonb_build_object('ok', false, 'error', 'signin'); end if;
  return jsonb_build_object('ok', true, 'booth', b,
    'person', (select person from mm.places where code = b),
    'days', (select jsonb_agg(to_jsonb(d) order by d.day) from mm.days d),
    'items', (select jsonb_agg(to_jsonb(i) order by i.no) from mm.items i
              where i.active or exists (select 1 from mm.movements m where m.place = b and m.item_no = i.no)),
    'movements', coalesce((select jsonb_agg(to_jsonb(m) order by m.created_at, m.item_no)
                           from mm.movements m where m.place = b), '[]'::jsonb),
    'openings', coalesce((select jsonb_agg(mm.opening_json(o)) from mm.openings o where o.booth = b
        and o.version = (select max(version) from mm.openings x where x.booth = b and x.day = o.day)), '[]'::jsonb),
    'closings', coalesce((select jsonb_agg(mm.closing_json(c)) from mm.closings c where c.booth = b
        and c.version = (select max(version) from mm.closings x where x.booth = b and x.day = c.day)), '[]'::jsonb));
end $$;

-- p_lines: [{id, item_no, qty, unit, note}]
create or replace function public.mm_booth_stock_in(p_token text, p_day date, p_round int,
  p_person text, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = '' as
$$
declare b text := mm.booth_of(p_token);
begin
  if b is null then return jsonb_build_object('ok', false, 'error', 'signin'); end if;
  if not mm.day_open(p_day) then return jsonb_build_object('ok', false, 'error', 'day_closed'); end if;
  if p_round is null or p_round not between 1 and 99 or btrim(coalesce(p_person,'')) = ''
     or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) not between 1 and 60 then
    return jsonb_build_object('ok', false, 'error', 'incomplete');
  end if;
  if exists (select 1 from jsonb_to_recordset(p_lines) as x(id uuid, item_no int, qty int, unit text)
             left join mm.items i on i.no = x.item_no and i.active
             where x.id is null or i.no is null or x.qty is null or x.qty not between 1 and 100000
                or x.unit is null or x.unit not in ('Case','Single','Big')
                or (x.unit = 'Big' and i.big_singles is null)) then
    return jsonb_build_object('ok', false, 'error', 'incomplete');
  end if;
  insert into mm.movements(id, day, movement, place, round, item_no, qty, unit, person, note, form, created_by)
  select x.id, p_day, 'Issue', b, p_round, x.item_no, x.qty, x.unit,
         left(btrim(p_person), 60), left(coalesce(x.note,''), 300), 'Booth app', b
  from jsonb_to_recordset(p_lines) as x(id uuid, item_no int, qty int, unit text, note text)
  on conflict (id) do nothing;
  return jsonb_build_object('ok', true);
end $$;

-- Correct or cancel one of the booth's own stock-in lines. The old values stay in the history.
create or replace function public.mm_booth_stock_edit(p_token text, p_id uuid, p_qty int, p_unit text,
  p_voided boolean, p_person text) returns jsonb
language plpgsql security definer set search_path = '' as
$$
declare b text := mm.booth_of(p_token); m mm.movements; n mm.movements;
begin
  if b is null then return jsonb_build_object('ok', false, 'error', 'signin'); end if;
  select * into m from mm.movements where id = p_id and place = b and movement = 'Issue' for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if not mm.day_open(m.day) then return jsonb_build_object('ok', false, 'error', 'day_closed'); end if;
  if p_qty is null or p_qty not between 1 and 100000 or p_unit is null or p_unit not in ('Case','Single','Big')
     or p_voided is null
     or (p_unit = 'Big' and not exists (select 1 from mm.items where no = m.item_no and big_singles is not null)) then
    return jsonb_build_object('ok', false, 'error', 'incomplete');
  end if;
  if (m.qty, m.unit, m.voided) is distinct from (p_qty, p_unit, p_voided) then
    update mm.movements set qty = p_qty, unit = p_unit, voided = p_voided where id = p_id returning * into n;
    insert into mm.audit(who, what, ref, old, new)
    values (b || ' ' || left(coalesce(p_person,''), 60), 'stock', p_id::text, to_jsonb(m), to_jsonb(n));
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- p_lines: [{item_no, cases, singles}] ; null = the booth does not know
create or replace function mm.save_opening(p_id uuid, p_booth text, p_day date, p_person text,
  p_lines jsonb, p_by text) returns jsonb
language plpgsql set search_path = '' as
$$
begin
  perform 1 from mm.places where code = p_booth for update;
  if exists (select 1 from mm.openings where id = p_id) then
    return jsonb_build_object('ok', true);
  end if;
  insert into mm.openings(id, booth, day, version, person, created_by)
  values (p_id, p_booth, p_day,
    coalesce((select max(version) from mm.openings where booth = p_booth and day = p_day), 0) + 1,
    left(btrim(coalesce(p_person,'')), 60), p_by);
  insert into mm.opening_lines(opening_id, item_no, cases, singles)
  select p_id, x.item_no, x.cases, case when x.cases is null then x.singles else coalesce(x.singles, 0) end
  from jsonb_to_recordset(p_lines) as x(item_no int, cases int, singles int);
  -- "3 cases" and "5 singles" are both full answers; only both-empty means unknown
  update mm.opening_lines set cases = 0 where opening_id = p_id and cases is null and singles is not null;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.mm_booth_opening(p_token text, p_id uuid, p_day date,
  p_person text, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = '' as
$$
declare b text := mm.booth_of(p_token);
begin
  if b is null then return jsonb_build_object('ok', false, 'error', 'signin'); end if;
  if not mm.day_open(p_day) then return jsonb_build_object('ok', false, 'error', 'day_closed'); end if;
  if p_id is null or btrim(coalesce(p_person,'')) = '' or jsonb_typeof(p_lines) <> 'array' then
    return jsonb_build_object('ok', false, 'error', 'incomplete');
  end if;
  return mm.save_opening(p_id, b, p_day, p_person, p_lines, b);
end $$;

create or replace function mm.save_closing(p_id uuid, p_booth text, p_day date, p_base int, p_person text,
  p_note text, p_lines jsonb, p_by text, p_strict boolean) returns jsonb
language plpgsql set search_path = '' as
$$
declare v int; bad int[]; bal record; l record; avail int; diff int;
begin
  -- one save at a time per booth
  perform 1 from mm.places where code = p_booth for update;
  if exists (select 1 from mm.closings where id = p_id) then
    return jsonb_build_object('ok', true);           -- already saved, sent again
  end if;
  v := coalesce((select max(version) from mm.closings where booth = p_booth and day = p_day), 0);
  if v <> coalesce(p_base, 0) then
    return jsonb_build_object('ok', false, 'error', 'conflict');
  end if;

  if p_strict then
    -- every item the booth holds needs both numbers typed
    select array_agg(h.item_no order by h.item_no) into bad
    from mm.balance(p_booth, p_day) h
    left join jsonb_to_recordset(p_lines) as x(item_no int, sold_cases int, sold_singles int, left_cases int, left_singles int)
      on x.item_no = h.item_no
    where h.held and (coalesce(x.sold_cases, x.sold_singles) is null or coalesce(x.left_cases, x.left_singles) is null);
    if bad is not null then
      return jsonb_build_object('ok', false, 'error', 'missing', 'items', to_jsonb(bad));
    end if;
    -- a difference, or damaged/free goods, needs a written note
    for l in select x.*, h.opening, h.received, h.returned, i.per_case from
        jsonb_to_recordset(p_lines) as x(item_no int, sold_cases int, sold_singles int, left_cases int,
          left_singles int, damaged int, free int, back int, note text)
        join mm.items i on i.no = x.item_no
        join mm.balance(p_booth, p_day) h on h.item_no = x.item_no
    loop
      diff := l.opening + l.received - l.returned + coalesce(l.back,0)
            - (coalesce(l.sold_cases,0) * l.per_case + coalesce(l.sold_singles,0))
            - (coalesce(l.left_cases,0) * l.per_case + coalesce(l.left_singles,0))
            - coalesce(l.damaged,0) - coalesce(l.free,0);
      if (diff is distinct from 0 or coalesce(l.damaged,0) + coalesce(l.free,0) > 0)
         and btrim(coalesce(l.note,'')) = '' then
        bad := bad || l.item_no;
      end if;
    end loop;
    if bad is not null then
      return jsonb_build_object('ok', false, 'error', 'note_needed', 'items', to_jsonb(bad));
    end if;
  end if;

  insert into mm.closings(id, booth, day, version, person, note, created_by)
  values (p_id, p_booth, p_day, v + 1, left(btrim(coalesce(p_person,'')), 60), left(coalesce(p_note,''), 500), p_by);
  insert into mm.closing_lines(closing_id, item_no, sold_cases, sold_singles, left_cases, left_singles,
                               damaged, free, back, sold_calc, note)
  select p_id, x.item_no,
    case when x.sold_singles is not null then coalesce(x.sold_cases, 0) else x.sold_cases end,
    case when x.sold_cases   is not null then coalesce(x.sold_singles, 0) else x.sold_singles end,
    case when x.left_singles is not null then coalesce(x.left_cases, 0) else x.left_cases end,
    case when x.left_cases   is not null then coalesce(x.left_singles, 0) else x.left_singles end,
    coalesce(x.damaged,0), coalesce(x.free,0), coalesce(x.back,0), coalesce(x.sold_calc,false),
    left(coalesce(x.note,''), 300)
  from jsonb_to_recordset(p_lines) as x(item_no int, sold_cases int, sold_singles int, left_cases int,
    left_singles int, damaged int, free int, back int, sold_calc boolean, note text);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.mm_booth_close(p_token text, p_id uuid, p_day date, p_base int,
  p_person text, p_note text, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = '' as
$$
declare b text := mm.booth_of(p_token);
begin
  if b is null then return jsonb_build_object('ok', false, 'error', 'signin'); end if;
  if not mm.day_open(p_day) then return jsonb_build_object('ok', false, 'error', 'day_closed'); end if;
  if p_id is null or btrim(coalesce(p_person,'')) = '' or jsonb_typeof(p_lines) <> 'array' then
    return jsonb_build_object('ok', false, 'error', 'incomplete');
  end if;
  return mm.save_closing(p_id, b, p_day, p_base, p_person, p_note, p_lines, b, true);
end $$;

-- ---------------------------------------------------------------- Tam's functions

create or replace function public.mm_admin_state(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as
$$
begin
  if not mm.is_admin(p_token) then return jsonb_build_object('ok', false, 'error', 'signin'); end if;
  return jsonb_build_object('ok', true, 'now', now(),
    'days', (select jsonb_agg(to_jsonb(d) order by d.day) from mm.days d),
    'places', (select jsonb_agg(jsonb_build_object('code', code, 'name', name_en, 'kind', kind,
                 'person', person, 'has_pin', pin_hash is not null) order by kind, code) from mm.places),
    'items', (select jsonb_agg(to_jsonb(i) order by i.no) from mm.items i),
    'movements', coalesce((select jsonb_agg(to_jsonb(m) order by m.day, m.created_at, m.item_no) from mm.movements m), '[]'::jsonb),
    'openings', coalesce((select jsonb_agg(mm.opening_json(o) order by o.booth, o.day, o.version) from mm.openings o), '[]'::jsonb),
    'closings', coalesce((select jsonb_agg(mm.closing_json(c) order by c.booth, c.day, c.version) from mm.closings c), '[]'::jsonb),
    'audit', coalesce((select jsonb_agg(to_jsonb(a) order by a.id desc)
                       from (select * from mm.audit order by id desc limit 500) a), '[]'::jsonb));
end $$;

-- Add or correct any stock movement.
create or replace function public.mm_admin_movement(p_token text, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as
$$
declare o mm.movements; n mm.movements; x mm.movements;
begin
  if not mm.is_admin(p_token) then return jsonb_build_object('ok', false, 'error', 'signin'); end if;
  x := jsonb_populate_record(null::mm.movements, p);
  if x.unit = 'Big' and not exists (select 1 from mm.items where no = x.item_no and big_singles is not null) then
    return jsonb_build_object('ok', false, 'error', 'incomplete');
  end if;
  if (x.movement in ('Receive','Damaged')) <> (x.place = 'STORE') then
    return jsonb_build_object('ok', false, 'error', 'place');
  end if;
  select * into o from mm.movements where id = x.id for update;
  if found then
    update mm.movements set day = x.day, movement = x.movement, place = x.place, round = x.round,
      item_no = x.item_no, qty = x.qty, unit = x.unit, person = coalesce(x.person,''),
      note = coalesce(x.note,''), voided = coalesce(x.voided,false)
      where id = x.id returning * into n;
    if to_jsonb(o) is distinct from to_jsonb(n) then
      insert into mm.audit(who, what, ref, old, new) values ('Admin','stock', x.id::text, to_jsonb(o), to_jsonb(n));
    end if;
  else
    insert into mm.movements(id, day, movement, place, round, item_no, qty, unit, person, note, form, created_by)
    values (x.id, x.day, x.movement, x.place, x.round, x.item_no, x.qty, x.unit, coalesce(x.person,''),
            coalesce(x.note,''), 'Admin', 'Admin');
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.mm_admin_close(p_token text, p_id uuid, p_booth text, p_day date, p_base int,
  p_note text, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = '' as
$$ begin
  if not mm.is_admin(p_token) then return jsonb_build_object('ok', false, 'error', 'signin'); end if;
  if not exists (select 1 from mm.places where code = p_booth and kind = 'booth') then
    return jsonb_build_object('ok', false, 'error', 'place'); end if;
  return mm.save_closing(p_id, p_booth, p_day, p_base, 'Admin', p_note, p_lines, 'Admin', false);
end $$;

create or replace function public.mm_admin_opening(p_token text, p_id uuid, p_booth text, p_day date,
  p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = '' as
$$ begin
  if not mm.is_admin(p_token) then return jsonb_build_object('ok', false, 'error', 'signin'); end if;
  if not exists (select 1 from mm.places where code = p_booth and kind = 'booth') then
    return jsonb_build_object('ok', false, 'error', 'place'); end if;
  return mm.save_opening(p_id, p_booth, p_day, 'Admin', p_lines, 'Admin');
end $$;

create or replace function public.mm_admin_item(p_token text, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as
$$
declare o mm.items; n mm.items; x mm.items;
begin
  if not mm.is_admin(p_token) then return jsonb_build_object('ok', false, 'error', 'signin'); end if;
  select * into o from mm.items where no = (p->>'no')::int for update;
  if found then
    x := jsonb_populate_record(o, p);
    update mm.items set name_en = x.name_en, name_lo = x.name_lo, case_en = x.case_en, case_lo = x.case_lo,
      single_en = x.single_en, single_lo = x.single_lo, per_case = x.per_case, big_lo = x.big_lo,
      big_singles = x.big_singles, price = x.price, refund = x.refund, active = x.active
      where no = x.no returning * into n;
    if to_jsonb(o) is distinct from to_jsonb(n) then
      insert into mm.audit(who, what, ref, old, new) values ('Admin','item', x.no::text, to_jsonb(o), to_jsonb(n));
    end if;
  else
    insert into mm.items(no, name_en, name_lo, per_case, price)
    values ((p->>'no')::int, p->>'name_en', coalesce(p->>'name_lo', p->>'name_en'),
            (p->>'per_case')::int, coalesce((p->>'price')::numeric, 0)) returning * into n;
    insert into mm.audit(who, what, ref, new) values ('Admin','item', n.no::text, to_jsonb(n));
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Makes a new random 6-digit PIN, signs that booth out everywhere, and shows the PIN once.
create or replace function public.mm_admin_new_pin(p_token text, p_booth text) returns jsonb
language plpgsql security definer set search_path = '' as
$$
declare pin text;
begin
  if not mm.is_admin(p_token) then return jsonb_build_object('ok', false, 'error', 'signin'); end if;
  if not exists (select 1 from mm.places where code = p_booth and kind = 'booth') then
    return jsonb_build_object('ok', false, 'error', 'place'); end if;
  pin := lpad(((('x' || encode(extensions.gen_random_bytes(6), 'hex'))::bit(48)::bigint) % 1000000)::text, 6, '0');
  update mm.places set pin_hash = extensions.crypt(pin, extensions.gen_salt('bf', 8)),
    fails = 0, locked_until = null where code = p_booth;
  delete from mm.sessions where place = p_booth;
  insert into mm.audit(who, what, ref) values ('Admin','new PIN', p_booth);
  return jsonb_build_object('ok', true, 'pin', pin);
end $$;

create or replace function public.mm_admin_day(p_token text, p_day date, p_open boolean) returns jsonb
language plpgsql security definer set search_path = '' as
$$ begin
  if not mm.is_admin(p_token) then return jsonb_build_object('ok', false, 'error', 'signin'); end if;
  insert into mm.days(day, open) values (p_day, p_open) on conflict (day) do update set open = excluded.open;
  insert into mm.audit(who, what, ref, new) values ('Admin','day', p_day::text, jsonb_build_object('open', p_open));
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- who may call what

revoke all on all tables in schema mm from public;
revoke all on all functions in schema mm from public;

do $$
declare f record; r text;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'mm\_%'
  loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon','authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then
        execute format('grant execute on function %s to %I', f.sig, r);
      end if;
    end loop;
  end loop;
end $$;

notify pgrst, 'reload schema';
