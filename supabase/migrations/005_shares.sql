-- Migration 005: Sharing by Link and QR Code (shares table + RLS)

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public.shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL UNIQUE REFERENCES public.files(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE DEFAULT translate(
    rtrim(encode(extensions.gen_random_bytes(24), 'base64'), '='),
    '+/',
    '-_'
  ),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_shares_token ON public.shares (token);

ALTER TABLE public.shares ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS shares_select_owner ON public.shares;
CREATE POLICY shares_select_owner
  ON public.shares
  FOR SELECT
  TO authenticated
  USING (
    public.is_approved()
    AND owner_id = auth.uid()
  );

DROP POLICY IF EXISTS shares_insert_owner_drive_file ON public.shares;
CREATE POLICY shares_insert_owner_drive_file
  ON public.shares
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_approved()
    AND owner_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.files f
      WHERE f.id = shares.file_id
        AND f.owner_id = auth.uid()
        AND f.scope = 'drive'
    )
  );

DROP POLICY IF EXISTS shares_update_owner ON public.shares;
CREATE POLICY shares_update_owner
  ON public.shares
  FOR UPDATE
  TO authenticated
  USING (
    public.is_approved()
    AND owner_id = auth.uid()
  )
  WITH CHECK (
    public.is_approved()
    AND owner_id = auth.uid()
  );

DROP POLICY IF EXISTS shares_delete_owner ON public.shares;
CREATE POLICY shares_delete_owner
  ON public.shares
  FOR DELETE
  TO authenticated
  USING (
    public.is_approved()
    AND owner_id = auth.uid()
  );
