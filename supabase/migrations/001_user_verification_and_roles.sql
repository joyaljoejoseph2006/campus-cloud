-- Migration 001: User Verification and Roles
-- Creates public.profiles, signup trigger, role/status RLS helpers, and strict RLS policies.

-- 1. Profiles table
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL UNIQUE,
  full_name text NOT NULL CHECK (char_length(trim(full_name)) >= 2),
  register_number text NOT NULL UNIQUE CHECK (char_length(trim(register_number)) >= 2),
  role text NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'teacher', 'administrator')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Automatic updated_at trigger helper
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 3. Auth signup trigger: creates a pending student profile from user metadata
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name text;
  v_register_number text;
BEGIN
  v_full_name := trim(COALESCE(NEW.raw_user_meta_data->>'full_name', ''));
  v_register_number := upper(trim(COALESCE(NEW.raw_user_meta_data->>'register_number', '')));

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
    'student',
    'pending'
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- 4. RLS helper functions (SECURITY DEFINER avoids infinite recursion on profiles)
CREATE OR REPLACE FUNCTION public.is_approved()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND status = 'approved'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND status = 'approved'
      AND role = 'administrator'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_teacher()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND status = 'approved'
      AND role = 'teacher'
  );
$$;

-- 5. Enable Row Level Security on profiles
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- Users can read only their own profile (so pending/rejected users see their status screen),
-- and approved admins can read all profiles.
DROP POLICY IF EXISTS profiles_select_own_or_admin ON public.profiles;
CREATE POLICY profiles_select_own_or_admin
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (
    id = auth.uid()
    OR public.is_admin()
  );

-- Only approved admins can update profiles (approve/reject users, assign roles).
DROP POLICY IF EXISTS profiles_update_admin_only ON public.profiles;
CREATE POLICY profiles_update_admin_only
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ============================================================================
-- FIRST ADMIN SETUP (Run manually in Supabase SQL Editor after signing up):
-- UPDATE public.profiles
-- SET role = 'administrator', status = 'approved'
-- WHERE email = 'your-admin-email@college.edu';
-- ============================================================================
