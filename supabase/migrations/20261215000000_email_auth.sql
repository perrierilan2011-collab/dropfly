-- ────────────────────────────────────────────────────────────────────────────
-- Switch profiles to email/password accounts
--
-- DROPly now uses Supabase email + password authentication. Existing projects
-- that already ran 20261214000000_init.sql can apply this migration to remove
-- the unused Discord identifier and align the signup trigger.
-- ────────────────────────────────────────────────────────────────────────────

alter table public.profiles drop column if exists discord_id;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_username text;
  v_display text;
  v_avatar text;
begin
  v_username := coalesce(
    nullif(btrim(meta ->> 'username'), ''),
    nullif(btrim(meta ->> 'user_name'), ''),
    nullif(btrim(meta ->> 'preferred_username'), ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    nullif(btrim(meta ->> 'full_name'), ''),
    'droply-user'
  );
  v_display := coalesce(
    nullif(btrim(meta ->> 'display_name'), ''),
    nullif(btrim(meta ->> 'full_name'), ''),
    nullif(btrim(meta ->> 'name'), ''),
    v_username
  );
  v_avatar := coalesce(
    nullif(meta ->> 'avatar_url', ''),
    nullif(meta ->> 'picture', '')
  );

  insert into public.profiles (id, username, display_name, avatar_url)
  values (
    new.id,
    left(v_username, 64),
    left(v_display, 80),
    left(v_avatar, 2048)
  )
  on conflict (id) do nothing;

  return new;
end;
$$;
