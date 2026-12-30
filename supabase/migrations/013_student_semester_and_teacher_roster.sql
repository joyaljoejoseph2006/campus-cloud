-- Migration 013: Allow Approved Students to Browse Classes/Notes by Semester & Teachers to View Roster (Idempotent)
-- Pending users remain strictly blocked (public.is_approved()).

-- 1. public.classes: approved users can read classes (so students can filter by semester/batch)
DROP POLICY IF EXISTS classes_select_member_or_admin ON public.classes;
DROP POLICY IF EXISTS classes_select_approved ON public.classes;
CREATE POLICY classes_select_approved
  ON public.classes
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR public.is_approved()
  );

-- 2. public.files: approved users can read class notes/videos; personal drive stays owner/admin only
DROP POLICY IF EXISTS files_select_authorized ON public.files;
CREATE POLICY files_select_authorized
  ON public.files
  FOR SELECT
  TO authenticated
  USING (
    public.is_approved()
    AND (
      public.is_admin()
      OR owner_id = auth.uid()
      OR scope = 'note'
    )
  );

-- 3. storage.objects: approved users can read class notes/videos from 'notes' bucket
DROP POLICY IF EXISTS notes_storage_select ON storage.objects;
CREATE POLICY notes_storage_select
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'notes'
    AND public.is_approved()
  );
