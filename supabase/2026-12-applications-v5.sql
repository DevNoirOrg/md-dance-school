-- =====================================================================
--  MD Dance School — v5: javítás a v4 után (órajelentkezés)
--
--  Hiba: a v4 óta az űrlap egy „Teljes név” mezőt küld (`nev` oszlop), de a
--  régi `vezeteknev` / `keresztnev` oszlopokon megmaradt a NOT NULL kényszer,
--  ezért minden új jelentkezés hibára futott:
--    null value in column "vezeteknev" of relation "applications" violates not-null constraint
--
--  Javítás: a két régi oszlop nem kötelező többé (az oszlopok és a régi
--  sorok adatai megmaradnak). NEM destruktív, többször is futtatható.
--  Supabase → SQL Editor → futtasd le egyszer.
-- =====================================================================

alter table mdschool.applications alter column vezeteknev drop not null;
alter table mdschool.applications alter column keresztnev drop not null;

-- ellenőrzés: a vezeteknev / keresztnev sorában is_nullable = YES legyen
select column_name, is_nullable
from information_schema.columns
where table_schema = 'mdschool' and table_name = 'applications'
  and column_name in ('vezeteknev', 'keresztnev', 'nev', 'telefon');
