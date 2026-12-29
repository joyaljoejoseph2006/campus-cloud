import { useState } from 'react';
import { Navbar } from './components/Navbar';
import { ErrorState, LoadingState } from './components/StateViews';
import { AuthProvider, useAuth } from './hooks/useAuth';
import { isSupabaseConfigured } from './lib/supabase';
import { AdminClassesPage } from './pages/AdminClassesPage';
import { AdminUsersPage } from './pages/AdminUsersPage';
import { AuthPage } from './pages/AuthPage';
import { ClassesPage } from './pages/ClassesPage';
import { DashboardPage } from './pages/DashboardPage';
import { DrivePage } from './pages/DrivePage';
import { PendingStatusPage } from './pages/PendingStatusPage';
import { SearchPage } from './pages/SearchPage';
import { SharePage } from './pages/SharePage';

function AppShell() {
  const { user, profile, loading, profileError, refreshProfile, signOut } = useAuth();
  const [activeTab, setActiveTab] = useState('dashboard');

  if (!isSupabaseConfigured) {
    return (
      <div className="main-container" style={{ maxWidth: '640px', paddingTop: '2.5rem' }}>
        <div className="card">
          <h2 className="card-title">Supabase Configuration Required</h2>
          <p className="muted">
            Copy <code>frontend/.env.example</code> to <code>frontend/.env</code> and add your
            Supabase Project URL and Anon Key, then restart the Vite dev server.
          </p>
          <pre className="code-block">
            {`VITE_SUPABASE_URL=https://your-project-ref.supabase.co\nVITE_SUPABASE_ANON_KEY=your-supabase-anon-key\nVITE_PYTHON_API_URL=http://localhost:8000`}
          </pre>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="main-container" style={{ paddingTop: '3rem' }}>
        <LoadingState message="Loading CampusCloud..." />
      </div>
    );
  }

  if (!user) {
    return <AuthPage />;
  }

  if (profileError || !profile) {
    return (
      <div className="app-shell">
        <Navbar activeTab={activeTab} onSelectTab={setActiveTab} />
        <main className="main-container">
          <div className="card">
            <ErrorState
              message={profileError || 'Profile record not found.'}
              onRetry={refreshProfile}
            />
            <div style={{ textAlign: 'center' }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={signOut}>
                Sign Out
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  if (profile.status !== 'approved') {
    return (
      <div className="app-shell">
        <Navbar activeTab={activeTab} onSelectTab={setActiveTab} />
        <PendingStatusPage />
      </div>
    );
  }

  return (
    <div className="app-shell">
      <Navbar activeTab={activeTab} onSelectTab={setActiveTab} />
      <main className="main-container">
        {activeTab === 'classes' ? (
          <ClassesPage />
        ) : activeTab === 'drive' ? (
          <DrivePage />
        ) : activeTab === 'search' ? (
          <SearchPage />
        ) : activeTab === 'admin-classes' && profile.role === 'administrator' ? (
          <AdminClassesPage />
        ) : activeTab === 'admin-users' && profile.role === 'administrator' ? (
          <AdminUsersPage />
        ) : (
          <DashboardPage onNavigate={setActiveTab} />
        )}
      </main>
    </div>
  );
}

function getShareTokenFromPath() {
  const match = window.location.pathname.match(/^\/share\/([^/]+)\/?$/);
  return match ? decodeURIComponent(match[1]) : null;
}

export default function App() {
  const shareToken = getShareTokenFromPath();
  if (shareToken) {
    return <SharePage token={shareToken} />;
  }

  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}
