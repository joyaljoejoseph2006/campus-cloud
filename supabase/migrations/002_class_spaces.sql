-- Migration 002: Class Spaces (classes, class_members, files, notes bucket + RLS + Realtime)

-- 1. Classes table
CREATE TABLE IF NOT EXISTS public.classes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(trim(name)) >= 2),
  code text NOT NULL UNIQUE CHECK (char_length(trim(code)) >= 2),
  description text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Class members table (links approved teachers and students to classes)
CREATE TABLE IF NOT EXISTS public.class_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id uuid NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  member_role text NOT NULL CHECK (member_role IN ('student', 'teacher')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (class_id, user_id)
);

-- Enforce that only approved users can be added to classes and students cannot be added as teachers
CREATE OR REPLACE FUNCTION public.validate_class_member()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile record;
BEGIN
  SELECT role, status INTO v_profile
  FROM public.profiles
  WHERE id = NEW.user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User profile not found.';
  END IF;

  IF v_profile.status <> 'approved' THEN
    RAISE EXCEPTION 'Only approved users can be added to a class.';
  END IF;

  IF NEW.member_role = 'teacher' AND v_profile.role NOT IN ('teacher', 'administrator') THEN
    RAISE EXCEPTION 'Only users with teacher or administrator role can be assigned as class teacher.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_class_member ON public.class_members;
CREATE TRIGGER trg_validate_class_member
  BEFORE INSERT OR UPDATE ON public.class_members
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_class_member();

-- 3. Unified files metadata table (used by class notes, personal drive, share links, and PDF search)
CREATE TABLE IF NOT EXISTS public.files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (scope IN ('note', 'drive')),
  class_id uuid REFERENCES public.classes(id) ON DELETE CASCADE,
  bucket_id text NOT NULL CHECK (bucket_id IN ('notes', 'drive')),
  storage_path text NOT NULL UNIQUE,
  file_name text NOT NULL,
  mime_type text,
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  title text,
  index_status text NOT NULL DEFAULT 'not_applicable'
    CHECK (index_status IN ('not_applicable', 'pending', 'indexed', 'no_text', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT files_scope_consistency CHECK (
    (scope = 'note' AND bucket_id = 'notes' AND class_id IS NOT NULL)
    OR
    (scope = 'drive' AND bucket_id = 'drive' AND class_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_files_class_created ON public.files (class_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_files_owner_scope ON public.files (owner_id, scope, created_at DESC);

-- 4. Membership helper functions (SECURITY DEFINER prevents RLS recursion)
CREATE OR REPLACE FUNCTION public.is_class_member(p_class_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.class_members
    WHERE class_id = p_class_id
      AND user_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.is_class_teacher(p_class_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.class_members
    WHERE class_id = p_class_id
      AND user_id = auth.uid()
      AND member_role = 'teacher'
  );
$$;

-- 5. Update profiles SELECT policy so approved class members can see classmates & teachers
DROP POLICY IF EXISTS profiles_select_own_or_admin ON public.profiles;
DROP POLICY IF EXISTS profiles_select_authorized ON public.profiles;
CREATE POLICY profiles_select_authorized
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (
    id = auth.uid()
    OR public.is_admin()
    OR (
      public.is_approved()
      AND EXISTS (
        SELECT 1
        FROM public.class_members cm1
        JOIN public.class_members cm2 ON cm1.class_id = cm2.class_id
        WHERE cm1.user_id = auth.uid()
          AND cm2.user_id = profiles.id
      )
    )
  );

-- 6. RLS on classes
ALTER TABLE public.classes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS classes_select_member_or_admin ON public.classes;
CREATE POLICY classes_select_member_or_admin
  ON public.classes
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR (public.is_approved() AND public.is_class_member(id))
  );

DROP POLICY IF EXISTS classes_insert_admin ON public.classes;
CREATE POLICY classes_insert_admin
  ON public.classes
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS classes_update_admin ON public.classes;
CREATE POLICY classes_update_admin
  ON public.classes
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS classes_delete_admin ON public.classes;
CREATE POLICY classes_delete_admin
  ON public.classes
  FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- 7. RLS on class_members
ALTER TABLE public.class_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS class_members_select_member_or_admin ON public.class_members;
CREATE POLICY class_members_select_member_or_admin
  ON public.class_members
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR (public.is_approved() AND public.is_class_member(class_id))
  );

DROP POLICY IF EXISTS class_members_insert_admin ON public.class_members;
CREATE POLICY class_members_insert_admin
  ON public.class_members
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS class_members_update_admin ON public.class_members;
CREATE POLICY class_members_update_admin
  ON public.class_members
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS class_members_delete_admin ON public.class_members;
CREATE POLICY class_members_delete_admin
  ON public.class_members
  FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- 8. RLS on files
ALTER TABLE public.files ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS files_select_authorized ON public.files;
CREATE POLICY files_select_authorized
  ON public.files
  FOR SELECT
  TO authenticated
  USING (
    public.is_approved()
    AND (
      (scope = 'drive' AND owner_id = auth.uid())
      OR (scope = 'note' AND (public.is_admin() OR public.is_class_member(class_id)))
    )
  );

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
        AND (public.is_teacher() OR public.is_admin())
        AND public.is_class_teacher(class_id)
      )
    )
  );

DROP POLICY IF EXISTS files_update_owner ON public.files;
CREATE POLICY files_update_owner
  ON public.files
  FOR UPDATE
  TO authenticated
  USING (public.is_approved() AND owner_id = auth.uid())
  WITH CHECK (public.is_approved() AND owner_id = auth.uid());

DROP POLICY IF EXISTS files_delete_owner_or_admin ON public.files;
CREATE POLICY files_delete_owner_or_admin
  ON public.files
  FOR DELETE
  TO authenticated
  USING (
    public.is_approved()
    AND (
      owner_id = auth.uid()
      OR (scope = 'note' AND public.is_admin())
    )
  );

-- 9. Private Storage bucket 'notes' (25 MB per-file cap)
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('notes', 'notes', false, 26214400)
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 26214400;

-- Storage RLS for notes bucket (path: {class_id}/{timestamp}_{filename})
DROP POLICY IF EXISTS notes_storage_select ON storage.objects;
CREATE POLICY notes_storage_select
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'notes'
    AND public.is_approved()
    AND (
      public.is_admin()
      OR EXISTS (
        SELECT 1
        FROM public.class_members cm
        WHERE cm.user_id = auth.uid()
          AND cm.class_id::text = (storage.foldername(name))[1]
      )
    )
  );

DROP POLICY IF EXISTS notes_storage_insert ON storage.objects;
CREATE POLICY notes_storage_insert
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'notes'
    AND public.is_approved()
    AND (public.is_teacher() OR public.is_admin())
    AND EXISTS (
      SELECT 1
      FROM public.class_members cm
      WHERE cm.user_id = auth.uid()
        AND cm.member_role = 'teacher'
        AND cm.class_id::text = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS notes_storage_delete ON storage.objects;
CREATE POLICY notes_storage_delete
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'notes'
    AND public.is_approved()
    AND (
      public.is_admin()
      OR (
        owner = auth.uid()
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

-- 10. Enable Supabase Realtime for live class notes updates
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'files'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.files;
  END IF;
END $$;
