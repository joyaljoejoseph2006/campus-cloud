import { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, Plus, RefreshCw, Trash2, UserPlus } from 'lucide-react';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews';
import { useAuth } from '../hooks/useAuth';
import { supabase } from '../lib/supabase';

export function AdminClassesPage() {
  const { user } = useAuth();
  const [classes, setClasses] = useState([]);
  const [approvedUsers, setApprovedUsers] = useState([]);
  const [members, setMembers] = useState([]);
  const [selectedClassId, setSelectedClassId] = useState('');

  const [loading, setLoading] = useState(true);
  const [membersLoading, setMembersLoading] = useState(false);
  const [error, setError] = useState('');
  const [actionMsg, setActionMsg] = useState('');

  // Create class form
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);

  // Add member form
  const [selectedTeacherId, setSelectedTeacherId] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [addingMember, setAddingMember] = useState(false);

  const loadClassesAndUsers = useCallback(async () => {
    setLoading(true);
    setError('');

    const [classesRes, usersRes] = await Promise.all([
      supabase
        .from('classes')
        .select('id, name, code, description, created_at')
        .order('created_at', { ascending: false }),
      supabase
        .from('profiles')
        .select('id, full_name, register_number, email, role, status')
        .eq('status', 'approved')
        .order('full_name', { ascending: true }),
    ]);

    if (classesRes.error) {
      setError(classesRes.error.message || 'Failed to load classes.');
    } else if (usersRes.error) {
      setError(usersRes.error.message || 'Failed to load approved users.');
    } else {
      const list = classesRes.data || [];
      setClasses(list);
      setApprovedUsers(usersRes.data || []);
      setSelectedClassId((prev) =>
        prev && list.some((c) => c.id === prev) ? prev : list[0]?.id || ''
      );
    }

    setLoading(false);
  }, []);

  const loadMembers = useCallback(async (classId) => {
    if (!classId) {
      setMembers([]);
      return;
    }

    setMembersLoading(true);
    const { data, error: memErr } = await supabase
      .from('class_members')
      .select('id, class_id, user_id, member_role, profiles(id, full_name, register_number, email, role)')
      .eq('class_id', classId)
      .order('member_role', { ascending: false });

    if (memErr) {
      setError(memErr.message || 'Failed to load class members.');
    } else {
      setMembers(data || []);
    }
    setMembersLoading(false);
  }, []);

  useEffect(() => {
    loadClassesAndUsers();
  }, [loadClassesAndUsers]);

  useEffect(() => {
    loadMembers(selectedClassId);
  }, [selectedClassId, loadMembers]);

  async function handleCreateClass(e) {
    e.preventDefault();
    setError('');
    setActionMsg('');

    const cleanName = name.trim();
    const cleanCode = code.trim().toUpperCase();
    if (cleanName.length < 2 || cleanCode.length < 2) {
      setError('Class name and code must each be at least 2 characters.');
      return;
    }

    setCreating(true);
    const { data, error: insertErr } = await supabase
      .from('classes')
      .insert({
        name: cleanName,
        code: cleanCode,
        description: description.trim() || null,
        created_by: user.id,
      })
      .select('id, name, code, description, created_at')
      .single();

    if (insertErr) {
      setError(insertErr.message || 'Failed to create class.');
    } else if (data) {
      setClasses((prev) => [data, ...prev]);
      setSelectedClassId(data.id);
      setName('');
      setCode('');
      setDescription('');
      setActionMsg(`Created class ${data.code} — ${data.name}.`);
    }
    setCreating(false);
  }

  async function handleDeleteClass(cls) {
    if (!window.confirm(`Delete class "${cls.code} — ${cls.name}" and all its notes?`)) {
      return;
    }
    setError('');
    setActionMsg('');

    const { error: delErr } = await supabase.from('classes').delete().eq('id', cls.id);
    if (delErr) {
      setError(delErr.message || 'Failed to delete class.');
      return;
    }

    const remaining = classes.filter((c) => c.id !== cls.id);
    setClasses(remaining);
    setSelectedClassId(remaining[0]?.id || '');
    setActionMsg(`Deleted class ${cls.code}.`);
  }

  async function handleAddMember(userId, memberRole) {
    if (!selectedClassId || !userId) return;
    setAddingMember(true);
    setError('');
    setActionMsg('');

    const { error: addErr } = await supabase.from('class_members').insert({
      class_id: selectedClassId,
      user_id: userId,
      member_role: memberRole,
    });

    if (addErr) {
      setError(addErr.message || 'Failed to add member.');
    } else {
      if (memberRole === 'teacher') setSelectedTeacherId('');
      else setSelectedStudentId('');
      await loadMembers(selectedClassId);
      setActionMsg(`Added ${memberRole} to class.`);
    }
    setAddingMember(false);
  }

  async function handleRemoveMember(memberRow) {
    setError('');
    setActionMsg('');

    const { error: remErr } = await supabase
      .from('class_members')
      .delete()
      .eq('id', memberRow.id);

    if (remErr) {
      setError(remErr.message || 'Failed to remove member.');
    } else {
      setMembers((prev) => prev.filter((m) => m.id !== memberRow.id));
      setActionMsg(`Removed ${memberRow.profiles?.full_name || 'member'} from class.`);
    }
  }

  const memberUserIds = useMemo(() => new Set(members.map((m) => m.user_id)), [members]);

  const availableTeachers = useMemo(
    () =>
      approvedUsers.filter(
        (u) => (u.role === 'teacher' || u.role === 'administrator') && !memberUserIds.has(u.id)
      ),
    [approvedUsers, memberUserIds]
  );

  const availableStudents = useMemo(
    () => approvedUsers.filter((u) => u.role === 'student' && !memberUserIds.has(u.id)),
    [approvedUsers, memberUserIds]
  );

  const selectedClass = classes.find((c) => c.id === selectedClassId) || null;
  const teachers = members.filter((m) => m.member_role === 'teacher');
  const students = members.filter((m) => m.member_role === 'student');

  return (
    <div className="form-stack">
      {actionMsg ? <div className="alert alert-success">{actionMsg}</div> : null}
      {error ? <div className="alert alert-error">{error}</div> : null}

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Create New Class</h2>
            <p className="muted" style={{ margin: '0.2rem 0 0' }}>
              Set up a course space, then assign teachers and students below.
            </p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadClassesAndUsers}>
            <RefreshCw size={15} />
            Refresh
          </button>
        </div>

        <form className="grid-2" onSubmit={handleCreateClass}>
          <div className="field">
            <label htmlFor="class-name">Class Name</label>
            <input
              id="class-name"
              type="text"
              className="input"
              placeholder="e.g. BCA Sem 6 Cloud Computing"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>

          <div className="field">
            <label htmlFor="class-code">Class Code (Unique)</label>
            <input
              id="class-code"
              type="text"
              className="input"
              placeholder="e.g. BCA601"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
            />
          </div>

          <div className="field" style={{ gridColumn: '1 / -1' }}>
            <label htmlFor="class-desc">Description (Optional)</label>
            <input
              id="class-desc"
              type="text"
              className="input"
              placeholder="Short syllabus or batch note"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div>
            <button type="submit" className="btn btn-primary" disabled={creating}>
              <Plus size={16} />
              {creating ? 'Creating...' : 'Create Class'}
            </button>
          </div>
        </form>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Manage Classes & Members</h2>
        </div>

        {loading ? (
          <LoadingState message="Loading classes..." />
        ) : error && classes.length === 0 ? (
          <ErrorState message={error} onRetry={loadClassesAndUsers} />
        ) : classes.length === 0 ? (
          <EmptyState
            title="No classes yet"
            description="Create your first department class using the form above."
          />
        ) : (
          <div className="class-layout">
            <div className="class-sidebar">
              {classes.map((cls) => (
                <button
                  key={cls.id}
                  type="button"
                  className={`class-item ${cls.id === selectedClassId ? 'active' : ''}`}
                  onClick={() => setSelectedClassId(cls.id)}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <BookOpen size={15} />
                    <strong>{cls.code}</strong>
                  </div>
                  <span className="muted" style={{ color: 'inherit', opacity: 0.85 }}>
                    {cls.name}
                  </span>
                </button>
              ))}
            </div>

            <div className="class-detail">
              {selectedClass ? (
                <>
                  <div className="card-header" style={{ marginBottom: '0.75rem' }}>
                    <div>
                      <h3 className="card-title">
                        {selectedClass.code} — {selectedClass.name}
                      </h3>
                      {selectedClass.description ? (
                        <p className="muted" style={{ margin: '0.2rem 0 0' }}>
                          {selectedClass.description}
                        </p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => handleDeleteClass(selectedClass)}
                    >
                      <Trash2 size={14} />
                      Delete Class
                    </button>
                  </div>

                  {membersLoading ? (
                    <LoadingState message="Loading class members..." />
                  ) : (
                    <div className="form-stack">
                      <div className="subpanel">
                        <strong>Assigned Teachers ({teachers.length})</strong>
                        <div className="inline-add">
                          <select
                            className="select"
                            value={selectedTeacherId}
                            onChange={(e) => setSelectedTeacherId(e.target.value)}
                          >
                            <option value="">Select approved teacher...</option>
                            {availableTeachers.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.full_name} ({t.register_number})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={!selectedTeacherId || addingMember}
                            onClick={() => handleAddMember(selectedTeacherId, 'teacher')}
                          >
                            <UserPlus size={14} />
                            Assign
                          </button>
                        </div>

                        {teachers.length === 0 ? (
                          <p className="muted" style={{ margin: 0 }}>
                            No teachers assigned yet.
                          </p>
                        ) : (
                          <div className="user-list">
                            {teachers.map((m) => (
                              <div key={m.id} className="member-chip">
                                <span>
                                  <strong>{m.profiles?.full_name}</strong>{' '}
                                  <span className="muted">({m.profiles?.register_number})</span>
                                </span>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => handleRemoveMember(m)}
                                >
                                  Remove
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="subpanel">
                        <strong>Enrolled Students ({students.length})</strong>
                        <div className="inline-add">
                          <select
                            className="select"
                            value={selectedStudentId}
                            onChange={(e) => setSelectedStudentId(e.target.value)}
                          >
                            <option value="">Select approved student...</option>
                            {availableStudents.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.full_name} ({s.register_number})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={!selectedStudentId || addingMember}
                            onClick={() => handleAddMember(selectedStudentId, 'student')}
                          >
                            <UserPlus size={14} />
                            Add
                          </button>
                        </div>

                        {students.length === 0 ? (
                          <p className="muted" style={{ margin: 0 }}>
                            No students enrolled yet.
                          </p>
                        ) : (
                          <div className="user-list">
                            {students.map((m) => (
                              <div key={m.id} className="member-chip">
                                <span>
                                  <strong>{m.profiles?.full_name}</strong>{' '}
                                  <span className="muted">({m.profiles?.register_number})</span>
                                </span>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => handleRemoveMember(m)}
                                >
                                  Remove
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
