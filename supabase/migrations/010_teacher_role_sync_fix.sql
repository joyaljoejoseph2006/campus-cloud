-- Migration 010: Teacher Role Sync Fix (Idempotent)
-- Fixes users who were assigned 'teacher' or signed up as 'teacher' but still appear as 'student':
--   1. Backfills public.profiles.role from auth.users.raw_user_meta_data->>'role' for 'teacher' signups.
--   2. Syncs public.profiles.role updates back into auth.users.raw_user_meta_data->>'role'.
--   3. Adds public.profiles to supabase_realtime so open browser tabs update role badges immediately.

-- 1. Backfill existing teacher signups whose profile stayed 'student' (never promotes to administrator)
UPDATE public.profiles p
SET role = 'teacher', updated_at = now()
FROM auth.users u
WHERE u.id = p.id
  AND p.role = 'student'
  AND lower(trim(COALESCE(u.raw_user_meta_data->>'role', ''))) = 'teacher';

-- 1b. Backfill class_members.member_role to match profiles.role for promoted teachers
UPDATE public.class_members cm
SET member_role = 'teacher'
FROM public.profiles p
WHERE p.id = cm.user_id
  AND p.role = 'teacher'
  AND cm.member_role = 'student';

-- 2. Keep auth.users.raw_user_meta_data.role and class_members.member_role in sync whenever public.profiles.role changes
CREATE OR REPLACE FUNCTION public.sync_profile_role_to_auth()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    UPDATE auth.users
    SET raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('role', NEW.role)
    WHERE id = NEW.id;

    IF NEW.role = 'teacher' THEN
      UPDATE public.class_members
      SET member_role = 'teacher'
      WHERE user_id = NEW.id
        AND member_role = 'student';
    ELSIF NEW.role = 'student' THEN
      UPDATE public.class_members
      SET member_role = 'student'
      WHERE user_id = NEW.id
        AND member_role = 'teacher';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_profile_role_to_auth ON public.profiles;
CREATE TRIGGER trg_sync_profile_role_to_auth
  AFTER UPDATE OF role ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_profile_role_to_auth();

-- 3. Enable Realtime on public.profiles so role/status updates reflect live in the UI
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'profiles'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles;
  END IF;
END $$;
