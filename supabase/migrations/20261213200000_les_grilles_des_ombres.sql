-- ─────────────────────────────────────────────────────────────────────────────
-- LES GRILLES DES OMBRES (13/12/2026, demande du propriétaire).
--
-- Des grilles dont chaque définition est une image montrée en ombre, qui retrouve
-- ses couleurs au fil des tours. Elles arrivent au catalogue comme des grilles
-- ordinaires, avec `ombres: true` dans leur charge utile (src/grillesOmbres.ts).
--
-- L'ORDRE : cette migration, puis match-api, puis le site. match-api lit la vue par
-- `select('*')` : déployée AVANT cette migration, elle tire comme avant, sans ombres.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. Le tirage sait quelles grilles sont des ombres.
--
-- `create or replace` n'ajoute une colonne qu'en FIN de liste : `ombres` vient après `theme`.
-- `with` est obligatoire : sans lui, la vue perdrait `security_invoker` (22/10/2026) et
-- lirait toutes les réponses avec les droits de son propriétaire.
create or replace view public.server_grid_selection with (security_invoker = true) as
select
  catalogue.id,
  catalogue.active,
  coalesce((catalogue.payload ->> 'dailyOnly')::boolean, false) as daily_only,
  coalesce(
    (
      select jsonb_agg(jsonb_build_object('answer', mot ->> 'answer') order by ordinalite)
      from jsonb_array_elements(catalogue.payload -> 'words') with ordinality as mots(mot, ordinalite)
    ),
    '[]'::jsonb
  ) as words,
  catalogue.payload ->> 'theme' as theme,
  coalesce((catalogue.payload ->> 'ombres')::boolean, false) as ombres
from public.server_grid_catalog as catalogue;

comment on view public.server_grid_selection is
  'Projection légère du catalogue pour le tirage : identifiant, drapeaux (défi du jour, thème, ombres) et réponses. Voir 20260918060000_vue_de_tirage_des_grilles.sql et 20261213200000_les_grilles_des_ombres.sql.';

revoke all on public.server_grid_selection from public, anon, authenticated;
grant select on public.server_grid_selection to service_role;
