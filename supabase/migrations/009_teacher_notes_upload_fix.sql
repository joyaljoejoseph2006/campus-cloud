-- Migration 009: Fix Teacher Class Notes Upload (Idempotent)
-- Ensures:
--   1. Signup trigger respects 'teacher' selection from AuthPage metadata (status remains 'pending'; never allows self-admin).
--   2. Approved class teachers can upload notes to storage.objects ('notes' bucket) and insert into public.files.
--   3. Approved administrators can also insert/upload notes when overseeing classes.
--   4. Pending users and outsider students remain strictly blocked.

-- 1. Update handle_new_user() to allow 'student' or 'teacher' from signup metadata (never 'administrator')
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name text;
  v_register_number text;
  v_requested_role text;
BEGIN
  v_full_name := trim(COALESCE(NEW.raw_user_meta_data->>'full_name', ''));
  v_register_number := upper(trim(COALESCE(NEW.raw_user_meta_data->>'register_number', '')));
  v_requested_role := lower(trim(COALESCE(NEW.raw_user_meta_data->>'role', 'student')));

  IF v_requested_role NOT IN ('student', 'teacher') THEN
    v_requested_role := 'student';
  END IF;

  IF char_length(v_full_name) < 2 THEN
    RAISE EXCEPTION 'Full name is required (minimum 2 characters).';
  END IF;

  IF char_length(v_register_number) < 2 THEN
    RAISE EXCEPTION 'Register number is required (minimum 2 characters).';
  END IF;

  INSERT INTO public.profiles (id, email, full_name, register_number, role, status)
  VALUES (
    NEW.id,
    lower(trim(NEW.email)),
    v_full_name,
    v_register_number,
    v_requested_role,
    'pending'
  );

  RETURN NEW;
END;
$$;

-- 2. Ensure 'notes' bucket exists and is private (25 MB limit)
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('notes', 'notes', false, 26214400)
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 26214400;

-- 3. public.files INSERT policy (idempotent replacement)
DROP POLICY IF EXISTS files_insert_authorized ON public.files;
CREATE POLICY files_insert_authorized
  ON public.files
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_approved()
    AND owner_id = auth.uid()
    AND (
      (scope = 'drive' AND bucket_id = 'drive' AND class_id IS NULL)
      OR (
        scope = 'note'
        AND bucket_id = 'notes'
        AND (
          public.is_admin()
          OR (public.is_teacher() AND public.is_class_teacher(class_id))
        )
      )
    )
  );

-- 4. storage.objects INSERT policy for 'notes' bucket (path: {class_id}/{timestamp}_{filename})
DROP POLICY IF EXISTS notes_storage_insert ON storage.objects;
CREATE POLICY notes_storage_insert
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'notes'
    AND public.is_approved()
    AND (
      public.is_admin()
      OR (
        public.is_teacher()
        AND EXISTS (
          SELECT 1
          FROM public.class_members cm
          WHERE cm.user_id = auth.uid()
            AND cm.member_role = 'teacher'
            AND cm.class_id::text = (storage.foldername(name))[1]
        )
      )
    )
  );
