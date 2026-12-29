# CampusCloud — BCA Department File-Sharing Portal

CampusCloud is a mobile-first web app built for a college department on **100% free tiers** (no credit card):
- **Frontend:** React (Vite) + JavaScript (hosted on Vercel or Netlify)
- **Database, Auth & Private File Storage:** Supabase (PostgreSQL + Row Level Security + Storage + Realtime)
- **PDF Indexing & Share Link Service:** Python FastAPI (hosted on Render free web service)

---

## Folder Structure

```text
CampusCloud/
├── frontend/                  # React (Vite) + JavaScript web app
├── backend-fastapi/           # FastAPI service (/health, /index, /share/{token})
├── supabase/
│   └── migrations/            # SQL migrations 001 to 006 (tables, RLS, buckets, RPCs)
└── tests/                     # Automated RLS & security verification script
```

---

## Step 1: Create & Configure the Supabase Project

1. Sign in to [Supabase](https://supabase.com) and create a new **Free** project.
2. Disable email confirmation for development:
   - Go to **Authentication → Sign In / Providers → Email**
   - Turn **OFF** *Confirm email* and save.
3. Open **SQL Editor** and run each migration file in exact numerical order:
   1. `supabase/migrations/001_user_verification_and_roles.sql`
   2. `supabase/migrations/002_class_spaces.sql`
   3. `supabase/migrations/003_assignment_dropbox.sql`
   4. `supabase/migrations/004_personal_drive.sql`
   5. `supabase/migrations/005_shares.sql`
   6. `supabase/migrations/006_pdf_search.sql`
   7. `supabase/migrations/007_schema_grants.sql`
4. Collect your keys from **Project Settings → API**:
   - `Project URL` (`SUPABASE_URL`)
   - `anon public` key (`VITE_SUPABASE_ANON_KEY`)
   - `service_role` secret key (`SUPABASE_SERVICE_ROLE_KEY` — **never** put this in `frontend/` or git)
   - Optional legacy `JWT Secret` (`SUPABASE_JWT_SECRET`, under **Project Settings → API → JWT Settings**) if your project issues HS256 tokens.

---

## Step 2: Configure Environment Variables (Local Development)

### Frontend (`frontend/.env`)
Copy `frontend/.env.example` to `frontend/.env`:
```env
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_ANON_KEY=your-supabase-anon-key
VITE_PYTHON_API_URL=http://localhost:8000
```

### Python Service (`backend-fastapi/.env`)
Copy `backend-fastapi/.env.example` to `backend-fastapi/.env`:
```env
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-supabase-service-role-key
SUPABASE_JWT_SECRET=
ALLOWED_ORIGINS=http://localhost:5173
```

---

## Step 3: Run Locally & Create the First Admin

1. Start the Python FastAPI service:
   ```powershell
   cd D:\Projects\CampusCloud\backend-fastapi
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   uvicorn main:app --reload --port 8000
   ```
2. Start the React Vite frontend:
   ```powershell
   cd D:\Projects\CampusCloud\frontend
   npm install
   npm run dev
   ```
3. Open `http://localhost:5173` and **Sign Up** with your admin account (e.g., `admin@college.edu`).
4. Promote that account to **approved administrator** in Supabase **SQL Editor**:
   ```sql
   UPDATE public.profiles
   SET role = 'administrator', status = 'approved'
   WHERE email = 'admin@college.edu';
   ```
5. Click **Check Status** in the browser — you now have full admin access to approve users, assign roles, and create classes.

---

## Step 4: Deploy on Free Tiers

### A. Deploy Python Service to Render (Free Web Service)
1. Push your repo to GitHub (confirm `.env` files are ignored by `.gitignore`).
2. On [Render](https://render.com), click **New + → Web Service** and connect the repository.
3. Configure:
   - **Root Directory:** `backend-fastapi`
   - **Runtime:** Python 3
   - **Build Command:** `pip install -r requirements.txt`
   - **Start Command:** `uvicorn main:app --host 0.0.0.0 --port $PORT`
   - **Instance Type:** Free
4. Add Environment Variables on Render:
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `SUPABASE_JWT_SECRET` (optional fallback if using HS256 tokens)
   - `ALLOWED_ORIGINS` = `https://your-frontend-domain.vercel.app` (your production frontend URL, no trailing slash)
5. Note your Render URL (e.g., `https://campuscloud-api.onrender.com`) and verify `GET /health` returns `{"status":"ok"}`.

> **Render Free Tier Sleep Behavior:** Render free web services sleep after ~15 minutes of inactivity. The frontend automatically displays *"Waking up the search & share service..."* and retries while Render boots.

### B. Deploy Frontend to Vercel or Netlify (Free Static Host)
- **Vercel:**
  - Import repo → **Root Directory:** `frontend`
  - **Build Command:** `npm run build`
  - **Output Directory:** `dist`
  - Add Env Vars: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_PYTHON_API_URL` (your Render URL)
  - `frontend/vercel.json` is already included so `/share/:token` routes work on refresh.
- **Netlify:**
  - Import repo → **Base directory:** `frontend`
  - **Build command:** `npm run build`
  - **Publish directory:** `frontend/dist`
  - Add the same 3 `VITE_*` Env Vars.
  - `frontend/public/_redirects` is already included so `/share/:token` routes work on refresh.

---

## Step 5: Run the Automated Security & RLS Verification Script

Make sure the Python service is running (local or deployed), then:

```powershell
cd D:\Projects\CampusCloud\tests
npm install
copy .env.example .env
# Fill in SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, PYTHON_API_URL
npm run test:rls
```

The script automatically creates temporary test users, verifies all 5 security rules (`a`–`e`), and cleans up its test records afterward.

---

## Security & Design Notes

- **Server-Side Deadlines:** Assignment deadlines are entered/displayed in **IST (`Asia/Kolkata`)** and stored as UTC `timestamptz`. Both `storage.objects` and `public.submissions` RLS policies compare against PostgreSQL `now()`, rejecting late uploads even via direct API calls.
- **Personal Drive Quota Trade-off:** The `drive` bucket enforces a **10 MB** per-file limit, while the `INSERT` RLS policy enforces `get_user_drive_used_bytes(auth.uid()) < get_drive_quota_bytes()` (default **20 MB** in `app_config`). Because the incoming file's `metadata->>'size'` is not reliably available inside Storage `INSERT` policies across all upload paths, once used space reaches 20 MB all further uploads are blocked by RLS (a user just under 20 MB could upload one final file up to 10 MB before hitting the lock).
- **Cascading Deletion:** Deleting a file removes the Storage object and deletes its row in `public.files`, which cascades (`ON DELETE CASCADE`) to `public.file_pages` and `public.shares`.
- **Scanned PDFs:** PDFs without an embedded text layer (scanned/image PDFs) are marked `no_text` with a clear message in the UI; OCR is out of scope.
