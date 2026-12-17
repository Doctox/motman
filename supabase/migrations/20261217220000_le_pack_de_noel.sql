-- Pack de Noël de l'Épicerie (vague Hiver, 17/12/2026) : l'avatar Père Noël
-- (humain, 1 400 plumes), le cadre Houx de Noël (exceptionnel, 5 400) et trois
-- animations : Flocons (commun, 1 300), Étoiles filantes (rare, 2 650) et
-- Feu d'artifice (rare, 2 750). Tous entrent dans le panier.
--
-- Lignes reprises de supabase/functions/account-api/cosmetic-catalog.json,
-- généré par scripts/build_supabase_cosmetic_catalog.mjs ; cosmetics.test.ts
-- vérifie que ce catalogue reprend exactement celui de l'appli.
insert into public.server_cosmetic_catalog (kind,item_id,name,rarity,price_feathers,availability,asset,active) values
  ('avatar','pere-noel','Père Noël','commun',1400,'epicerie','/assets/avatars/pere-noel.webp',true),
  ('frame','cadre-houx','Houx de Noël','exceptionnel',5400,'epicerie','/assets/frames/cadre-houx.webp',true),
  ('animation','flocons','Flocons','commun',1300,'epicerie','/assets/animations/lab/flocons.png',true),
  ('animation','etoiles-filantes','Étoiles filantes','rare',2650,'epicerie','/assets/animations/lab/etoiles-filantes.png',true),
  ('animation','feu-artifice','Feu d’artifice','rare',2750,'epicerie','/assets/animations/lab/feu-artifice.png',true)
on conflict (kind,item_id) do update set name=excluded.name,rarity=excluded.rarity,price_feathers=excluded.price_feathers,
  availability=excluded.availability,asset=excluded.asset,active=excluded.active,updated_at=now();

do $$
begin
  if (select count(*) from public.server_cosmetic_catalog
      where active and availability='epicerie'
        and (kind,item_id) in (('avatar','pere-noel'),('frame','cadre-houx'),('animation','flocons'),
                               ('animation','etoiles-filantes'),('animation','feu-artifice'))) <> 5 then
    raise exception 'Le pack de Noël n''est pas entierement en vente.';
  end if;
end
$$;
