-- =====================================================================
--  MD Dance School — kiemelt hírek
--
--  A bepipált („Kiemelt a főoldalon”) hírek mindig megjelennek a főoldalon
--  (legfeljebb 4), a maradék helyen a legfrissebbek. Nem destruktív,
--  többször is futtatható. A meglévő hírek alapból NEM kiemeltek, így a
--  főoldal változatlan marad, amíg senki nem pipál be semmit.
--
--  FUTTATÁS SORRENDJE: előbb ez az SQL, utána a deploy (az új kód már
--  olvassa a featured oszlopot).
-- =====================================================================

alter table mdschool.news
  add column if not exists featured boolean not null default false;

-- Ellenőrzés
select count(*) filter (where featured) as kiemelt, count(*) as osszes from mdschool.news;
