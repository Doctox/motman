-- Les grilles des ombres (migration 20261213200000).
--
-- Trois promesses en base :
--   1. la vue du tirage dit quelles grilles sont des ombres, et reste fermée aux joueurs ;
--   2. la file n'apparie que deux recherches dont les cases « Ombres » / « Définitions »
--      se recoupent : « Ombres » seules ne tombe jamais sur « Définitions » seules ;
--   3. une recherche garde ses cases, et la découverte les rend à match-api, qui tire la
--      grille dans ce que les deux joueurs ont en commun.

begin;

do $$
declare
  a constant uuid := 'f0bd1213-0000-4000-8000-0000000000a1';
  b constant uuid := 'f0bd1213-0000-4000-8000-0000000000b2';
  c constant uuid := 'f0bd1213-0000-4000-8000-0000000000c3';
  resultat jsonb;
begin
  insert into auth.users(id, is_anonymous, created_at, updated_at)
  values
    (a, false, pg_catalog.clock_timestamp(), pg_catalog.clock_timestamp()),
    (b, false, pg_catalog.clock_timestamp(), pg_catalog.clock_timestamp()),
    (c, false, pg_catalog.clock_timestamp(), pg_catalog.clock_timestamp());

  delete from public.server_match_searches;

  -- ── La vue du tirage ──────────────────────────────────────────────────────
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'server_grid_selection' and column_name = 'ombres'
  ) then
    raise exception 'La vue du tirage doit exposer la colonne ombres';
  end if;
  if exists (select 1 from public.server_grid_selection where ombres is null) then
    raise exception 'Une grille sans drapeau doit valoir false, jamais null';
  end if;
  if has_table_privilege('authenticated', 'public.server_grid_selection', 'select') then
    raise exception 'La vue du tirage rassemble toutes les réponses : jamais lisible par un joueur';
  end if;

  -- ── Un choix inconnu est refusé ───────────────────────────────────────────
  resultat := public.server_matchmake_atomic(a, 'realtime', null, null, null, null, null, null, 'classique', 'tout');
  if resultat ->> 'status' <> 'invalid' then raise exception 'Choix de grilles inconnu accepté : %', resultat; end if;

  -- ── Les cases tiennent la file ────────────────────────────────────────────
  perform public.server_matchmake_atomic(a, 'realtime', null, null, null, null, null, null, 'classique', 'ombres');
  if (select choix_grilles from public.server_match_searches where user_id = a) <> 'ombres' then
    raise exception 'La recherche doit garder ses cases';
  end if;
  -- Dans une même transaction, now() donne la même heure à toutes les recherches, et la
  -- file départage alors par identifiant, tiré au hasard : ce test échouait une fois sur
  -- deux (CI du 13/12/2026). La recherche de A devient la plus ancienne, comme en vrai.
  update public.server_match_searches set created_at = created_at - interval '5 seconds' where user_id = a;

  -- Sans choix (un client d'avant les ombres), ce sont les définitions seules.
  resultat := public.server_matchmake_atomic(b, 'realtime', null, null, null, null, null, null);
  if resultat ->> 'status' <> 'waiting' then
    raise exception '« Définitions » seules ne doit pas tomber sur « Ombres » seules : %', resultat;
  end if;
  if (select choix_grilles from public.server_match_searches where user_id = b) <> 'definitions' then
    raise exception 'Sans choix, la recherche est « définitions »';
  end if;

  -- Les deux cases : il trouve le plus ancien, et la découverte rend les cases de l'autre.
  resultat := public.server_matchmake_atomic(c, 'realtime', null, null, null, null, null, null, 'classique', 'les-deux');
  if resultat ->> 'status' <> 'candidate' or resultat ->> 'opponentId' <> a::text then
    raise exception 'Les deux cases doivent trouver « Ombres » seules : %', resultat;
  end if;
  if resultat ->> 'choixGrilles' <> 'ombres' then
    raise exception 'La découverte doit rendre les cases du candidat : %', resultat;
  end if;
end;
$$;

rollback;
