-- Migration 004: Personal Drive (app_config quota, SQL usage calculation, drive bucket + RLS)

-- 1. Config table for configurable limits (default 20 MB per user)
CREATE TABLE IF NOT EXISTS public.app_config (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.app_config (key, value)
VALUES ('drive_quota_bytes', '20971520')
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.app_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS app_config_select_approved ON public.app_config;
CREATE POLICY app_config_select_approved
  ON public.app_config
  FOR SELECT
  TO authenticated
  USING (public.is_approved());

DROP POLICY IF EXISTS app_config_write_admin ON public.app_config;
CREATE POLICY app_config_write_admin
  ON public.app_config
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 2. SQL helper: fetch configured drive quota in bytes (default 20 MB = 20,971,520 bytes)
CREATE OR REPLACE FUNCTION public.get_drive_quota_bytes()
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT value::bigint FROM public.app_config WHERE key = 'drive_quota_bytes'),
    20971520::bigint
  );
$$;

-- 3. SQL helper: calculate a user's used Drive space from storage.objects records
CREATE OR REPLACE FUNCTION public.get_user_drive_used_bytes(p_user_id uuid DEFAULT auth.uid())
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, storage
AS $$
  SELECT COALESCE(SUM((metadata->>'size')::bigint), 0)::bigint
  FROM storage.objects
  WHERE bucket_id = 'drive'
    AND (storage.foldername(name))[1] = p_user_id::text;
$$;

-- 4. Private Storage bucket 'drive' (10 MB per-file cap = 10,485,760 bytes)
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('drive', 'drive', false, 10485760)
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 10485760;

-- Storage RLS for drive bucket (path: {user_id}/{filename})
DROP POLICY IF EXISTS drive_storage_select_own ON storage.objects;
CREATE POLICY drive_storage_select_own
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'drive'
    AND public.is_approved()
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS drive_storage_insert_own_under_quota ON storage.objects;
CREATE POLICY drive_storage_insert_own_under_quota
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'drive'
    AND public.is_approved()
    AND (storage.foldername(name))[1] = auth.uid()::text
    AND public.get_user_drive_used_bytes(auth.uid()) < public.get_drive_quota_bytes()
  );

DROP POLICY IF EXISTS drive_storage_delete_own ON storage.objects;
CREATE POLICY drive_storage_delete_own
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'drive'
    AND public.is_approved()
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
