import { BookOpen, Cloud, FolderKanban, HardDrive, Home, LogOut, Search, ShieldCheck } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';

export function Navbar({ activeTab, onSelectTab }) {
  const { profile, signOut } = useAuth();

  const tabs = [
    { id: 'dashboard', label: 'Home', icon: Home },
    { id: 'classes', label: 'Classes', icon: BookOpen },
    { id: 'drive', label: 'Personal Drive', icon: HardDrive },
    { id: 'search', label: 'PDF Search', icon: Search },
  ];

  if (profile?.role === 'administrator' && profile?.status === 'approved') {
    tabs.push({ id: 'admin-classes', label: 'Manage Classes', icon: FolderKanban });
    tabs.push({ id: 'admin-users', label: 'Users & Roles', icon: ShieldCheck });
  }

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="brand">
          <span className="brand-icon">
            <Cloud size={22} />
          </span>
          <span>CampusCloud</span>
        </div>

        <div className="topbar-user">
          {profile ? (
            <>
              <span className="muted" title={profile.email}>
                {profile.full_name} ({profile.register_number})
              </span>
              <span className="badge badge-role">{profile.role}</span>
            </>
          ) : null}
          <button type="button" className="btn btn-secondary btn-sm" onClick={signOut}>
            <LogOut size={15} />
            Sign Out
          </button>
        </div>
      </div>

      {profile?.status === 'approved' ? (
        <nav className="nav-tabs" aria-label="Primary navigation">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                className={`nav-tab ${activeTab === tab.id ? 'active' : ''}`}
                onClick={() => onSelectTab(tab.id)}
              >
                <Icon size={15} />
                {tab.label}
              </button>
            );
          })}
        </nav>
      ) : null}
    </header>
  );
}
