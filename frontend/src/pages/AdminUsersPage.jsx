import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, RefreshCw, X } from 'lucide-react';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews';
import { useAuth } from '../hooks/useAuth';
import { formatIST } from '../lib/date';
import { supabase } from '../lib/supabase';

const STATUS_FILTERS = ['pending', 'approved', 'rejected', 'all'];
const ROLES = ['student', 'teacher', 'administrator'];

export function AdminUsersPage() {
  const { user } = useAuth();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionMsg, setActionMsg] = useState('');
  const [statusFilter, setStatusFilter] = useState('pending');
  const [search, setSearch] = useState('');
  const [savingId, setSavingId] = useState(null);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError('');
    const { data, error: fetchError } = await supabase
      .from('profiles')
      .select('id, email, full_name, register_number, role, status, created_at')
      .order('created_at', { ascending: false });

    if (fetchError) {
      setError(fetchError.message || 'Failed to load user profiles.');
    } else {
      setUsers(data || []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  async function updateUser(targetId, updates) {
    setSavingId(targetId);
    setActionMsg('');
    setError('');

    const { data, error: updateError } = await supabase
      .from('profiles')
      .update(updates)
      .eq('id', targetId)
      .select('id, email, full_name, register_number, role, status, created_at')
      .single();

    if (updateError) {
      setError(updateError.message || 'Failed to update user.');
    } else if (data) {
      setUsers((prev) => prev.map((u) => (u.id === targetId ? data : u)));
      setActionMsg(`Updated ${data.full_name} (${data.role} · ${data.status}).`);
    }
    setSavingId(null);
  }

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (statusFilter !== 'all' && u.status !== statusFilter) return false;
      if (!q) return true;
      return (
        u.full_name.toLowerCase().includes(q) ||
        u.register_number.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q)
      );
    });
  }, [users, statusFilter, search]);

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h2 className="card-title">User Verification & Roles</h2>
          <p className="muted" style={{ margin: '0.2rem 0 0' }}>
            Approve or reject pending registrations and assign department roles.
          </p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={loadUsers}>
          <RefreshCw size={15} />
          Refresh
        </button>
      </div>

      {actionMsg ? <div className="alert alert-success">{actionMsg}</div> : null}
      {error && !loading ? <div className="alert alert-error">{error}</div> : null}

      <div className="filter-bar">
        <div className="pill-group" role="group" aria-label="Filter by status">
          {STATUS_FILTERS.map((status) => (
            <button
              key={status}
              type="button"
              className={`pill ${statusFilter === status ? 'active' : ''}`}
              onClick={() => setStatusFilter(status)}
            >
              {status.charAt(0).toUpperCase() + status.slice(1)}
            </button>
          ))}
        </div>

        <input
          type="search"
          className="input"
          style={{ maxWidth: '280px' }}
          placeholder="Search name, reg no, e-mail..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {loading ? (
        <LoadingState message="Loading users..." />
      ) : error && users.length === 0 ? (
        <ErrorState message={error} onRetry={loadUsers} />
      ) : filteredUsers.length === 0 ? (
        <EmptyState
          title="No matching users"
          description={
            statusFilter === 'pending'
              ? 'No pending user requests right now.'
              : 'Try changing the status filter or search term.'
          }
        />
      ) : (
        <div className="user-list">
          {filteredUsers.map((u) => {
            const isSelf = u.id === user?.id;
            const isSaving = savingId === u.id;

            return (
              <div key={u.id} className="user-row">
                <div className="user-meta">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <strong>{u.full_name}</strong>
                    <span className="badge badge-role">{u.register_number}</span>
                    <span className={`badge badge-${u.status}`}>{u.status}</span>
                    {isSelf ? <span className="muted">(You)</span> : null}
                  </div>
                  <span className="muted">
                    {u.email} · Joined {formatIST(u.created_at)}
                  </span>
                </div>

                <div className="user-actions">
                  <select
                    aria-label={`Role for ${u.full_name}`}
                    className="select"
                    style={{ width: 'auto', minHeight: '34px', padding: '0.25rem 0.6rem' }}
                    value={u.role}
                    disabled={isSaving || isSelf}
                    onChange={(e) => updateUser(u.id, { role: e.target.value })}
                  >
                    {ROLES.map((role) => (
                      <option key={role} value={role}>
                        {role.charAt(0).toUpperCase() + role.slice(1)}
                      </option>
                    ))}
                  </select>

                  {u.status !== 'approved' ? (
                    <button
                      type="button"
                      className="btn btn-success btn-sm"
                      disabled={isSaving}
                      onClick={() => updateUser(u.id, { status: 'approved' })}
                    >
                      <Check size={14} />
                      Approve
                    </button>
                  ) : null}

                  {u.status !== 'rejected' && !isSelf ? (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={isSaving}
                      onClick={() => updateUser(u.id, { status: 'rejected' })}
                    >
                      <X size={14} />
                      Reject
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
