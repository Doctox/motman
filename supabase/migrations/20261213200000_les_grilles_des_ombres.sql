-- ─────────────────────────────────────────────────────────────────────────────
-- LES GRILLES DES OMBRES (13/12/2026, demande du propriétaire).
--
-- Des grilles dont chaque définition est une image montrée en ombre, qui retrouve
-- ses couleurs au fil des tours. Elles arrivent au catalogue comme des grilles
-- ordinaires, avec `ombres: true` dans leur charge utile (src/grillesOmbres.ts).
--
-- Trois parties :
--   1. la vue du tirage dit quelles grilles sont des ombres ;
--   2. chaque recherche et chaque invitation garde les cases « Définitions » / « Ombres »
--      du joueur ;
--   3. la file n'apparie que deux recherches dont les cases se recoupent.
--
-- L'ORDRE : cette migration, puis match-api, puis le site. Déployée AVANT la migration,
-- match-api tient quand même : elle lit la vue par `select('*')`, et retombe sur l'ancienne
-- signature de la file (PGRST202) et sur l'invitation sans cases (PGRST204).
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

-- 2. Les cases « Ombres » / « Définitions » de chaque recherche et de chaque invitation.
alter table public.server_match_searches
  add column if not exists choix_grilles text not null default 'definitions'
  check (choix_grilles in ('definitions', 'ombres', 'les-deux'));

alter table public.server_match_invitations
  add column if not exists choix_grilles text not null default 'definitions'
  check (choix_grilles in ('definitions', 'ombres', 'les-deux'));

comment on column public.server_match_searches.choix_grilles is
  'Les cases cochées avant la recherche : definitions, ombres ou les-deux. La file n''apparie que deux choix qui se recoupent.';
comment on column public.server_match_invitations.choix_grilles is
  'Les cases de celui qui invite : la grille de la partie se tire dans ce choix.';

-- Ce que deux choix ont en commun, ou null : la même règle que choixCommun (src/grillesOmbres.ts).
create or replace function private.choix_commun(premier text, second text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when premier = 'les-deux' then second
    when second = 'les-deux' then premier
    when premier = second then premier
    else null
  end;
$$;

revoke all on function private.choix_commun(text, text) from public, anon, authenticated;
grant execute on function private.choix_commun(text, text) to service_role;

-- 3. La file tient compte des cases. Recopiée de 20261104120000 (les humains d'abord) ; ce
-- qui change porte la date du 13/12/2026. Un paramètre de plus : l'ancienne signature part,
-- sans quoi PostgREST ne saurait laquelle appeler.
drop function public.server_matchmake_atomic(uuid, text, uuid, uuid, text, jsonb, timestamptz, timestamptz, text);

create function public.server_matchmake_atomic(
  p_user_id uuid,
  p_pace text,
  p_candidate_id uuid,
  p_claim_token uuid,
  p_grid_id text,
  p_state jsonb,
  p_turn_started_at timestamptz,
  p_turn_ends_at timestamptz,
  p_variante text default 'classique',
  p_choix_grilles text default 'definitions'
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  candidate_search public.server_match_searches%rowtype;
  own_search public.server_match_searches%rowtype;
  created_match public.server_matches%rowtype;
  next_claim_token uuid;
  partie_en_cours uuid;
  partie_cedee uuid;
  joueur_en_lecture uuid;
  choix_du_lecteur text;
begin
  if p_user_id is null or p_pace not in ('realtime', 'async') then
    return jsonb_build_object('status', 'invalid');
  end if;
  -- Un duel en chaîne est une partie en temps limité (02/11/2026).
  if p_variante is null or p_variante not in ('classique', 'chaine') or (p_variante = 'chaine' and p_pace <> 'realtime') then
    return jsonb_build_object('status', 'invalid');
  end if;
  -- Les cases « Ombres » / « Définitions » (13/12/2026). Sans elles : définitions.
  if p_choix_grilles is null or p_choix_grilles not in ('definitions', 'ombres', 'les-deux') then
    return jsonb_build_object('status', 'invalid');
  end if;

  -- A very short transaction-wide lock per pace makes discovery/reservation
  -- deterministic and avoids symmetric A->B / B->A queue races.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('motman:matchmaking:' || p_pace, 0)
  );

  update public.server_match_searches
  set claim_token = null,
      claimed_by = null,
      claim_expires_at = null,
      updated_at = pg_catalog.clock_timestamp()
  where pace = p_pace
    and claim_expires_at <= pg_catalog.clock_timestamp();

  -- PERSONNE EN PARTIE N'A DE LIGNE EN FILE (04/11/2026), sauf le temps d'une réservation.
  delete from public.server_match_searches as search
  where search.pace = p_pace
    and search.claim_token is null
    and (
      search.partie_auto is not null
      or (p_pace = 'realtime' and private.en_partie_limitee(search.user_id) is not null)
    );

  if p_candidate_id is not null and p_claim_token is not null then
    select search.*
    into candidate_search
    from public.server_match_searches as search
    where search.user_id = p_candidate_id
      and search.pace = p_pace
      and search.variante = p_variante
      and search.claim_token = p_claim_token
      and search.claimed_by = p_user_id
      and search.claim_expires_at > pg_catalog.clock_timestamp()
    for update;

    if found then
      partie_cedee := candidate_search.partie_auto;
      if p_candidate_id = p_user_id
        or p_grid_id is null
        or p_state is null
        or p_turn_started_at is null
        or p_turn_ends_at is null
        or p_turn_ends_at <= p_turn_started_at
        or p_state -> 'playerIds' is distinct from jsonb_build_array(p_candidate_id, p_user_id)
        -- La partie doit être de la variante qu'ils ont cherchée, l'un comme l'autre.
        or (p_state -> 'chaine' is not null) is distinct from (p_variante = 'chaine')
        -- Leurs cases se recoupent (13/12/2026). Le TYPE de la grille, lui, est l'affaire du
        -- tirage (chooseGrid) : sans grille du type voulu, il en sert une de l'autre plutôt que
        -- de laisser deux joueurs sans partie, et ce contrôle les renverrait en boucle.
        or private.choix_commun(candidate_search.choix_grilles, p_choix_grilles) is null
        or not exists (
          select 1
          from public.server_grid_catalog as grid
          where grid.id = p_grid_id
            and grid.active is true
        )
        or exists (
          select 1
          from public.blocks as block
          where (block.owner_id = p_user_id and block.blocked_id = p_candidate_id)
             or (block.owner_id = p_candidate_id and block.blocked_id = p_user_id)
        )
        -- En temps limité, l'un ou l'autre en plein défi du jour (19/10/2026).
        or (p_pace = 'realtime' and (private.en_plein_defi(p_candidate_id) or private.en_plein_defi(p_user_id)))
        -- Une partie à la fois (04/11/2026). Seule cède une partie automatique encore en lecture.
        or (p_pace = 'realtime' and private.en_partie_limitee(p_user_id) is not null)
        or (p_pace = 'realtime' and private.en_partie_limitee(p_candidate_id) is distinct from partie_cedee)
        or (partie_cedee is not null and not private.partie_auto_en_lecture(partie_cedee))
        or not exists (
          select 1
          from public.profiles as profile
          where profile.id = p_candidate_id
            and profile.status = 'active'
        )
      then
        update public.server_match_searches
        set claim_token = null,
            claimed_by = null,
            claim_expires_at = null,
            updated_at = pg_catalog.clock_timestamp()
        where id = candidate_search.id;
        return jsonb_build_object('status', 'retry');
      end if;

      insert into public.server_matches (
        mode,
        pace,
        grid_id,
        state,
        status,
        current_player_id,
        turn_number,
        turn_started_at,
        turn_ends_at
      )
      values (
        'normal',
        p_pace,
        p_grid_id,
        p_state,
        'active',
        p_candidate_id,
        1,
        p_turn_started_at,
        p_turn_ends_at
      )
      returning * into created_match;

      perform private.ceder_la_place(partie_cedee, created_match.id);

      insert into public.match_participants(match_id, user_id, opponent_id)
      values
        (created_match.id, p_candidate_id, p_user_id),
        (created_match.id, p_user_id, p_candidate_id);

      delete from public.server_match_searches
      where pace = p_pace
        and user_id in (p_user_id, p_candidate_id);

      return jsonb_build_object(
        'status', 'matched',
        'created', true,
        'matchId', created_match.id,
        'opponentId', p_candidate_id,
        'match', to_jsonb(created_match)
      );
    end if;
  end if;

  select search.*
  into own_search
  from public.server_match_searches as search
  where search.user_id = p_user_id
    and search.pace = p_pace
  for update;

  if found
    and own_search.claim_token is not null
    and own_search.claim_expires_at > pg_catalog.clock_timestamp()
    and own_search.claimed_by <> p_user_id
  then
    return jsonb_build_object('status', 'waiting', 'claimed', true);
  end if;

  -- EN PLEIN DÉFI DU JOUR (19/10/2026) : pas de partie en temps limité qui l'en
  -- ferait sortir. Sa recherche reste en file pour l'après-défi.
  if p_pace = 'realtime' and private.en_plein_defi(p_user_id) then
    return jsonb_build_object('status', 'waiting', 'claimed', false);
  end if;

  -- DÉJÀ EN PARTIE (04/11/2026) : « Rejouer » arrive après la naissance de la partie.
  -- On lui rend la partie au lieu de le remettre en file.
  if p_pace = 'realtime' then
    partie_en_cours := private.en_partie_limitee(p_user_id);
    if partie_en_cours is not null then
      delete from public.server_match_searches
      where user_id = p_user_id
        and pace = p_pace;
      return jsonb_build_object('status', 'en-partie', 'matchId', partie_en_cours);
    end if;
  end if;

  select search.*
  into candidate_search
  from public.server_match_searches as search
  join public.profiles as profile on profile.id = search.user_id
  where search.pace = p_pace
    and search.variante = p_variante
    -- Deux joueurs ne jouent ensemble que si leurs cases se recoupent (13/12/2026).
    and private.choix_commun(search.choix_grilles, p_choix_grilles) is not null
    and search.user_id <> p_user_id
    and profile.status = 'active'
    -- Ni proposé à un autre tant qu'il joue son défi du jour (19/10/2026).
    and (p_pace = 'async' or not private.en_plein_defi(search.user_id))
    and (search.claim_token is null or search.claim_expires_at <= pg_catalog.clock_timestamp())
    -- FRAÎCHEUR, en temps limité seulement. `updated_at` est rafraîchi à chaque
    -- sondage `state` du propriétaire (60 s au pire, en arrière-plan). Une ligne
    -- muette depuis deux minutes appartient à quelqu'un qui n'est plus là.
    and (
      p_pace = 'async'
      or search.updated_at > pg_catalog.clock_timestamp() - interval '2 minutes'
    )
    and not exists (
      select 1
      from public.blocks as block
      where (block.owner_id = p_user_id and block.blocked_id = search.user_id)
         or (block.owner_id = search.user_id and block.blocked_id = p_user_id)
    )
  order by search.created_at, search.id
  for update of search skip locked
  limit 1;

  if found then
    next_claim_token := pg_catalog.gen_random_uuid();
    update public.server_match_searches
    set claim_token = next_claim_token,
        claimed_by = p_user_id,
        claim_expires_at = pg_catalog.clock_timestamp() + interval '20 seconds',
        updated_at = pg_catalog.clock_timestamp()
    where id = candidate_search.id;

    delete from public.server_match_searches
    where user_id = p_user_id
      and pace = p_pace;

    return jsonb_build_object(
      'status', 'candidate',
      'opponentId', candidate_search.user_id,
      'claimToken', next_claim_token,
      'choixGrilles', candidate_search.choix_grilles
    );
  end if;

  -- LES HUMAINS D'ABORD (04/11/2026). Personne en file : quelqu'un lit-il sa grille
  -- contre l'automate ? Il n'a encore rien joué, il joue contre cet humain.
  if p_pace = 'realtime' then
    select participant.user_id, partie.id, coalesce(partie.state ->> 'choixDeGrilles', 'definitions')
    into joueur_en_lecture, partie_cedee, choix_du_lecteur
    from public.server_matches as partie
    join public.match_participants as participant on participant.match_id = partie.id
    join public.profiles as profile on profile.id = participant.user_id
    where partie.status = 'active'
      and private.partie_auto_en_lecture(partie.id)
      and (partie.state -> 'chaine' is not null) = (p_variante = 'chaine')
      and private.choix_commun(coalesce(partie.state ->> 'choixDeGrilles', 'definitions'), p_choix_grilles) is not null
      and profile.status = 'active'
      and not private.en_plein_defi(participant.user_id)
      and not exists (
        select 1
        from public.blocks as block
        where (block.owner_id = p_user_id and block.blocked_id = participant.user_id)
           or (block.owner_id = participant.user_id and block.blocked_id = p_user_id)
      )
      and not exists (
        select 1
        from public.server_match_searches as search
        where search.user_id = participant.user_id
          and search.pace = p_pace
      )
    order by partie.created_at, partie.id
    for update of partie skip locked
    limit 1;

    if found then
      next_claim_token := pg_catalog.gen_random_uuid();
      insert into public.server_match_searches (
        user_id, pace, variante, choix_grilles, claim_token, claimed_by, claim_expires_at, partie_auto, updated_at
      )
      values (
        joueur_en_lecture, p_pace, p_variante, choix_du_lecteur, next_claim_token, p_user_id,
        pg_catalog.clock_timestamp() + interval '20 seconds', partie_cedee, pg_catalog.clock_timestamp()
      );

      delete from public.server_match_searches
      where user_id = p_user_id
        and pace = p_pace;

      return jsonb_build_object(
        'status', 'candidate',
        'opponentId', joueur_en_lecture,
        'claimToken', next_claim_token,
        'choixGrilles', choix_du_lecteur
      );
    end if;
  end if;

  insert into public.server_match_searches (
    user_id,
    pace,
    variante,
    choix_grilles,
    claim_token,
    claimed_by,
    claim_expires_at,
    updated_at
  )
  values (p_user_id, p_pace, p_variante, p_choix_grilles, null, null, null, pg_catalog.clock_timestamp())
  on conflict (user_id, pace) do update
  set variante = excluded.variante,
      choix_grilles = excluded.choix_grilles,
      claim_token = null,
      claimed_by = null,
      claim_expires_at = null,
      updated_at = excluded.updated_at;

  return jsonb_build_object('status', 'waiting', 'claimed', false);
end;
$$;

revoke all on function public.server_matchmake_atomic(
  uuid, text, uuid, uuid, text, jsonb, timestamptz, timestamptz, text, text
) from public, anon, authenticated;

grant execute on function public.server_matchmake_atomic(
  uuid, text, uuid, uuid, text, jsonb, timestamptz, timestamptz, text, text
) to service_role;

comment on function public.server_matchmake_atomic(
  uuid, text, uuid, uuid, text, jsonb, timestamptz, timestamptz, text, text
) is 'File normale : découverte, réservation puis création atomique. N''apparie que deux recherches de même rythme, même variante, et dont les cases Ombres / Définitions se recoupent (13/12/2026).';
