import { BookOpen, FolderKanban, HardDrive, Search, ShieldCheck, UserCheck } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { formatIST } from '../lib/date';

export function DashboardPage({ onNavigate }) {
  const { profile } = useAuth();

  return (
    <div className="grid-2">
      <div className="card">
        <div className="card-header">
          <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <UserCheck size={20} color="var(--success)" />
            Verified Account
          </h2>
          <span className={`badge badge-${profile?.status}`}>{profile?.status}</span>
        </div>

        <div className="form-stack" style={{ gap: '0.45rem', fontSize: '0.92rem' }}>
          <div>
            <strong>Full Name:</strong> {profile?.full_name}
          </div>
          <div>
            <strong>Register Number:</strong> {profile?.register_number}
          </div>
          <div>
            <strong>E-mail:</strong> {profile?.email}
          </div>
          <div>
            <strong>Role:</strong> <span className="badge badge-role">{profile?.role}</span>
          </div>
          <div>
            <strong>Member Since:</strong> {formatIST(profile?.created_at)}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Quick Actions</h2>
        </div>

        <div className="form-stack">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onNavigate('classes')}
          >
            <BookOpen size={16} />
            Open Class Spaces & Assignments
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onNavigate('drive')}
          >
            <HardDrive size={16} />
            Open Personal Drive
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onNavigate('search')}
          >
            <Search size={16} />
            Search Inside PDFs
          </button>

          {profile?.role === 'administrator' ? (
            <>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onNavigate('admin-classes')}
              >
                <FolderKanban size={16} />
                Create & Manage Classes
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onNavigate('admin-users')}
              >
                <ShieldCheck size={16} />
                Manage Users & Roles
              </button>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
