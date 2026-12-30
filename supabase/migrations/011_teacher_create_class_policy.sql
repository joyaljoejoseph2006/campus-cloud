-- Migration 011: Allow Approved Teachers to Create Classes & Self-Enroll as Class Teacher (Idempotent)
-- Pending users and students remain strictly blocked.

-- 1. public.classes INSERT policy: allow approved administrators OR approved teachers (for classes they create)
DROP POLICY IF EXISTS classes_insert_admin ON public.classes;
DROP POLICY IF EXISTS classes_insert_teacher_or_admin ON public.classes;
CREATE POLICY classes_insert_teacher_or_admin
  ON public.classes
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_approved()
    AND (
      public.is_admin()
      OR (public.is_teacher() AND created_by = auth.uid())
    )
  );

-- 2. public.class_members INSERT policy: allow approved admins to enroll anyone,
--    OR allow approved teachers to enroll themselves as 'teacher' in a class they created.
DROP POLICY IF EXISTS class_members_insert_admin ON public.class_members;
DROP POLICY IF EXISTS class_members_insert_teacher_or_admin ON public.class_members;
CREATE POLICY class_members_insert_teacher_or_admin
  ON public.class_members
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_approved()
    AND (
      public.is_admin()
      OR (
        public.is_teacher()
        AND user_id = auth.uid()
        AND member_role = 'teacher'
        AND EXISTS (
          SELECT 1
          FROM public.classes c
          WHERE c.id = class_members.class_id
            AND c.created_by = auth.uid()
        )
      )
    )
  );
