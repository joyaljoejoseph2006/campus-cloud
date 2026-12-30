-- Migration 008: Role Separation & Admin Oversight
-- Clearly separates:
--   1. Teachers: directly upload, update, and manage class notes & assignment deadlines in their assigned classes.
--   2. Administrators: enroll/manage students & teachers and oversee PDF search/indexing, shares, and cloud storage.
-- Preserves: pending-user blocking (is_approved()), outsider-student isolation (is_class_member()), and RLS on all tables.

-- 1. public.files: allow class teachers to manage notes in their class, and admins to oversee all files
DROP POLICY IF EXISTS files_select_authorized ON public.files;
CREATE POLICY files_select_authorized
  ON public.files
  FOR SELECT
  TO authenticated
  USING (
    public.is_approved()
    AND (
      public.is_admin()
      OR (scope = 'drive' AND owner_id = auth.uid())
      OR (scope = 'note' AND public.is_class_member(class_id))
    )
  );

DROP POLICY IF EXISTS files_update_owner ON public.files;
CREATE POLICY files_update_authorized
  ON public.files
  FOR UPDATE
  TO authenticated
  USING (
    public.is_approved()
    AND (
      owner_id = auth.uid()
      OR public.is_admin()
      OR (scope = 'note' AND public.is_teacher() AND public.is_class_teacher(class_id))
    )
  )
  WITH CHECK (
    public.is_approved()
    AND (
      owner_id = auth.uid()
      OR public.is_admin()
      OR (scope = 'note' AND public.is_teacher() AND public.is_class_teacher(class_id))
    )
  );

DROP POLICY IF EXISTS files_delete_owner_or_admin ON public.files;
CREATE POLICY files_delete_authorized
  ON public.files
  FOR DELETE
  TO authenticated
  USING (
    public.is_approved()
    AND (
      owner_id = auth.uid()
      OR public.is_admin()
      OR (scope = 'note' AND public.is_teacher() AND public.is_class_teacher(class_id))
    )
  );

-- 2. public.file_pages: allow administrators to oversee PDF search across all indexed files
DROP POLICY IF EXISTS file_pages_select_mirrored ON public.file_pages;
CREATE POLICY file_pages_select_mirrored
  ON public.file_pages
  FOR SELECT
  TO authenticated
  USING (
    public.is_approved()
    AND (
      public.is_admin()
      OR EXISTS (
        SELECT 1
        FROM public.files f
        WHERE f.id = file_pages.file_id
          AND (
            (f.scope = 'drive' AND f.owner_id = auth.uid())
            OR (f.scope = 'note' AND public.is_class_member(f.class_id))
          )
      )
    )
  );

-- 3. public.shares: allow administrators to oversee and revoke/toggle share links
DROP POLICY IF EXISTS shares_select_owner ON public.shares;
CREATE POLICY shares_select_owner_or_admin
  ON public.shares
  FOR SELECT
  TO authenticated
  USING (
    public.is_approved()
    AND (owner_id = auth.uid() OR public.is_admin())
  );

DROP POLICY IF EXISTS shares_update_owner ON public.shares;
CREATE POLICY shares_update_owner_or_admin
  ON public.shares
  FOR UPDATE
  TO authenticated
  USING (
    public.is_approved()
    AND (owner_id = auth.uid() OR public.is_admin())
  )
  WITH CHECK (
    public.is_approved()
    AND (owner_id = auth.uid() OR public.is_admin())
  );

DROP POLICY IF EXISTS shares_delete_owner ON public.shares;
CREATE POLICY shares_delete_owner_or_admin
  ON public.shares
  FOR DELETE
  TO authenticated
  USING (
    public.is_approved()
    AND (owner_id = auth.uid() OR public.is_admin())
  );
