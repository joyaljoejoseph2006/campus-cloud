import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, CheckCircle2, Clock, Download, Plus, Trash2, Upload, Users } from 'lucide-react';
import { EmptyState, ErrorState, LoadingState } from './StateViews';
import { useAuth } from '../hooks/useAuth';
import { formatIST, istInputToUtcIso } from '../lib/date';
import { createSignedDownloadUrl, formatBytes, sanitizeFileName } from '../lib/files';
import { supabase } from '../lib/supabase';

export function AssignmentsSection({ classId, isClassTeacher, isClassStudent }) {
  const { user, profile } = useAuth();
  const isAdmin = profile?.role === 'administrator';

  const [assignments, setAssignments] = useState([]);
  const [mySubmissions, setMySubmissions] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionMsg, setActionMsg] = useState('');

  // Teacher: create assignment form
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [deadlineIst, setDeadlineIst] = useState('');
  const [creating, setCreating] = useState(false);

  // Student: per-assignment selected file & upload state
  const [selectedFiles, setSelectedFiles] = useState({});
  const [uploadingId, setUploadingId] = useState(null);

  // Teacher/Admin: inspect submissions for an assignment
  const [inspectAssignment, setInspectAssignment] = useState(null);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [rosterRows, setRosterRows] = useState([]);

  const loadAssignments = useCallback(async () => {
    if (!classId || !user) return;
    setLoading(true);
    setError('');

    const { data, error: fetchErr } = await supabase
      .from('assignments')
      .select('id, class_id, created_by, title, description, deadline, created_at')
      .eq('class_id', classId)
      .order('deadline', { ascending: true });

    if (fetchErr) {
      setError(fetchErr.message || 'Failed to load assignments.');
      setLoading(false);
      return;
    }

    const list = data || [];
    setAssignments(list);

    if (isClassStudent && list.length > 0) {
      const { data: subs, error: subErr } = await supabase
        .from('submissions')
        .select('id, assignment_id, student_id, storage_path, file_name, size_bytes, submitted_at')
        .eq('student_id', user.id)
        .in(
          'assignment_id',
          list.map((a) => a.id)
        );

      if (!subErr && subs) {
        const map = {};
        for (const s of subs) {
          map[s.assignment_id] = s;
        }
        setMySubmissions(map);
      }
    } else {
      setMySubmissions({});
    }

    setLoading(false);
  }, [classId, user, isClassStudent]);

  useEffect(() => {
    setInspectAssignment(null);
    loadAssignments();
  }, [loadAssignments]);

  async function handleCreateAssignment(e) {
    e.preventDefault();
    setError('');
    setActionMsg('');

    const cleanTitle = title.trim();
    const utcDeadline = istInputToUtcIso(deadlineIst);
    if (cleanTitle.length < 2) {
      setError('Assignment title must be at least 2 characters.');
      return;
    }
    if (!utcDeadline) {
      setError('Please select a valid deadline in IST.');
      return;
    }

    setCreating(true);
    const { data, error: insertErr } = await supabase
      .from('assignments')
      .insert({
        class_id: classId,
        created_by: user.id,
        title: cleanTitle,
        description: description.trim() || null,
        deadline: utcDeadline,
      })
      .select('id, class_id, created_by, title, description, deadline, created_at')
      .single();

    if (insertErr) {
      setError(insertErr.message || 'Failed to create assignment.');
    } else if (data) {
      setAssignments((prev) =>
        [...prev, data].sort((a, b) => new Date(a.deadline) - new Date(b.deadline))
      );
      setTitle('');
      setDescription('');
      setDeadlineIst('');
      setActionMsg(`Created assignment "${data.title}".`);
    }
    setCreating(false);
  }

  async function handleDeleteAssignment(assignment) {
    if (!window.confirm(`Delete assignment "${assignment.title}" and all its submissions?`)) {
      return;
    }
    setError('');
    setActionMsg('');

    const { error: delErr } = await supabase
      .from('assignments')
      .delete()
      .eq('id', assignment.id);

    if (delErr) {
      setError(delErr.message || 'Failed to delete assignment.');
      return;
    }

    setAssignments((prev) => prev.filter((a) => a.id !== assignment.id));
    if (inspectAssignment?.id === assignment.id) {
      setInspectAssignment(null);
    }
    setActionMsg(`Deleted assignment "${assignment.title}".`);
  }

  async function handleStudentSubmit(e, assignment) {
    e.preventDefault();
    const file = selectedFiles[assignment.id];
    if (!file) return;

    setUploadingId(assignment.id);
    setError('');
    setActionMsg('');

    const safeName = sanitizeFileName(file.name);
    const storagePath = `${assignment.id}/${user.id}/${Date.now()}_${safeName}`;
    const existing = mySubmissions[assignment.id];

    try {
      const { error: uploadErr } = await supabase.storage
        .from('submissions')
        .upload(storagePath, file, {
          contentType: file.type || 'application/octet-stream',
          upsert: false,
        });

      if (uploadErr) {
        if (uploadErr.message?.toLowerCase().includes('row-level security')) {
          throw new Error('Submission rejected by server: the deadline has passed.');
        }
        throw uploadErr;
      }

      if (existing) {
        const { data: updated, error: updErr } = await supabase
          .from('submissions')
          .update({
            storage_path: storagePath,
            file_name: file.name,
            size_bytes: file.size,
          })
          .eq('id', existing.id)
          .select('id, assignment_id, student_id, storage_path, file_name, size_bytes, submitted_at')
          .single();

        if (updErr) {
          await supabase.storage.from('submissions').remove([storagePath]);
          throw updErr;
        }

        // Remove previous file after successful replacement
        await supabase.storage.from('submissions').remove([existing.storage_path]);
        setMySubmissions((prev) => ({ ...prev, [assignment.id]: updated }));
      } else {
        const { data: inserted, error: insErr } = await supabase
          .from('submissions')
          .insert({
            assignment_id: assignment.id,
            student_id: user.id,
            storage_path: storagePath,
            file_name: file.name,
            size_bytes: file.size,
          })
          .select('id, assignment_id, student_id, storage_path, file_name, size_bytes, submitted_at')
          .single();

        if (insErr) {
          await supabase.storage.from('submissions').remove([storagePath]);
          if (insErr.message?.toLowerCase().includes('row-level security')) {
            throw new Error('Submission rejected by server: the deadline has passed.');
          }
          throw insErr;
        }

        setMySubmissions((prev) => ({ ...prev, [assignment.id]: inserted }));
      }

      setSelectedFiles((prev) => ({ ...prev, [assignment.id]: null }));
      e.target.reset();
      setActionMsg(`Submitted "${file.name}" for ${assignment.title}.`);
    } catch (err) {
      setError(err.message || 'Failed to submit assignment.');
    } finally {
      setUploadingId(null);
    }
  }

  async function handleInspectSubmissions(assignment) {
    setInspectAssignment(assignment);
    setRosterLoading(true);
    setError('');

    const [membersRes, subsRes] = await Promise.all([
      supabase
        .from('class_members')
        .select('user_id, profiles(id, full_name, register_number, email)')
        .eq('class_id', classId)
        .eq('member_role', 'student'),
      supabase
        .from('submissions')
        .select('id, assignment_id, student_id, storage_path, file_name, size_bytes, submitted_at')
        .eq('assignment_id', assignment.id),
    ]);

    if (membersRes.error) {
      setError(membersRes.error.message || 'Failed to load class student roster.');
      setRosterLoading(false);
      return;
    }

    if (subsRes.error) {
      setError(subsRes.error.message || 'Failed to load submissions.');
      setRosterLoading(false);
      return;
    }

    const subMap = {};
    for (const s of subsRes.data || []) {
      subMap[s.student_id] = s;
    }

    const merged = (membersRes.data || [])
      .map((m) => ({
        student: m.profiles,
        submission: subMap[m.user_id] || null,
      }))
      .sort((a, b) => {
        if (Boolean(a.submission) !== Boolean(b.submission)) {
          return a.submission ? -1 : 1;
        }
        return (a.student?.register_number || '').localeCompare(b.student?.register_number || '');
      });

    setRosterRows(merged);
    setRosterLoading(false);
  }

  async function handleDownloadSubmission(storagePath) {
    setError('');
    try {
      const url = await createSignedDownloadUrl('submissions', storagePath, 60);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setError(err.message || 'Could not generate download link.');
    }
  }

  const submittedCount = rosterRows.filter((r) => Boolean(r.submission)).length;

  return (
    <div className="form-stack">
      {actionMsg ? <div className="alert alert-success">{actionMsg}</div> : null}
      {error ? <div className="alert alert-error">{error}</div> : null}

      {isClassTeacher ? (
        <form className="subpanel form-stack" onSubmit={handleCreateAssignment}>
          <strong>Create Assignment Drop Box</strong>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="assign-title">Title</label>
              <input
                id="assign-title"
                type="text"
                className="input"
                placeholder="e.g. Lab 3 - Docker Compose"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="assign-deadline">Deadline (IST — Asia/Kolkata)</label>
              <input
                id="assign-deadline"
                type="datetime-local"
                className="input"
                value={deadlineIst}
                onChange={(e) => setDeadlineIst(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="assign-desc">Instructions (Optional)</label>
            <input
              id="assign-desc"
              type="text"
              className="input"
              placeholder="Upload a single PDF or ZIP report"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={creating}>
              <Plus size={14} />
              {creating ? 'Creating...' : 'Create Assignment'}
            </button>
          </div>
        </form>
      ) : null}

      {loading ? (
        <LoadingState message="Loading assignments..." />
      ) : error && assignments.length === 0 ? (
        <ErrorState message={error} onRetry={loadAssignments} />
      ) : assignments.length === 0 ? (
        <EmptyState
          title="No assignments yet"
          description={
            isClassTeacher
              ? 'Create an assignment above with an IST deadline.'
              : 'Your teacher has not posted any assignments for this class yet.'
          }
        />
      ) : (
        <div className="user-list">
          {assignments.map((a) => {
            const isPastDeadline = Date.now() > new Date(a.deadline).getTime();
            const mySub = mySubmissions[a.id];

            return (
              <div key={a.id} className="subpanel">
                <div className="card-header" style={{ marginBottom: 0 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <strong>{a.title}</strong>
                      <span className={`badge ${isPastDeadline ? 'badge-rejected' : 'badge-approved'}`}>
                        {isPastDeadline ? 'Closed' : 'Open'}
                      </span>
                    </div>
                    {a.description ? (
                      <p className="muted" style={{ margin: '0.2rem 0 0' }}>
                        {a.description}
                      </p>
                    ) : null}
                    <p
                      className="muted"
                      style={{
                        margin: '0.25rem 0 0',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.35rem',
                      }}
                    >
                      <CalendarClock size={14} />
                      Deadline: {formatIST(a.deadline)}
                    </p>
                  </div>

                  {isClassTeacher || isAdmin ? (
                    <div className="user-actions">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => handleInspectSubmissions(a)}
                      >
                        <Users size={14} />
                        Submissions
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => handleDeleteAssignment(a)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ) : null}
                </div>

                {isClassStudent ? (
                  <div
                    style={{
                      borderTop: '1px solid var(--border)',
                      paddingTop: '0.7rem',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.6rem',
                    }}
                  >
                    {mySub ? (
                      <div className="member-chip">
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                            <CheckCircle2 size={15} color="var(--success)" />
                            <strong>Submitted: {mySub.file_name}</strong>
                          </div>
                          <span className="muted">
                            {formatBytes(mySub.size_bytes)} · {formatIST(mySub.submitted_at)}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleDownloadSubmission(mySub.storage_path)}
                        >
                          <Download size={14} />
                          Download
                        </button>
                      </div>
                    ) : (
                      <div className="muted" style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        <Clock size={14} />
                        {isPastDeadline ? 'Not submitted (deadline passed).' : 'Not submitted yet.'}
                      </div>
                    )}

                    {!isPastDeadline ? (
                      <form
                        className="inline-add"
                        onSubmit={(e) => handleStudentSubmit(e, a)}
                      >
                        <input
                          type="file"
                          className="input"
                          aria-label={`Upload submission for ${a.title}`}
                          onChange={(e) =>
                            setSelectedFiles((prev) => ({
                              ...prev,
                              [a.id]: e.target.files?.[0] || null,
                            }))
                          }
                          required
                        />
                        <button
                          type="submit"
                          className="btn btn-primary btn-sm"
                          disabled={uploadingId === a.id || !selectedFiles[a.id]}
                        >
                          <Upload size={14} />
                          {uploadingId === a.id
                            ? 'Uploading...'
                            : mySub
                            ? 'Replace'
                            : 'Submit'}
                        </button>
                      </form>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      {inspectAssignment ? (
        <div className="card" style={{ marginTop: '0.5rem', marginBottom: 0 }}>
          <div className="card-header">
            <div>
              <h4 className="card-title" style={{ fontSize: '1rem' }}>
                Submissions: {inspectAssignment.title}
              </h4>
              <p className="muted" style={{ margin: '0.2rem 0 0' }}>
                Submitted {submittedCount} of {rosterRows.length} enrolled students · Deadline{' '}
                {formatIST(inspectAssignment.deadline)}
              </p>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setInspectAssignment(null)}
            >
              Close
            </button>
          </div>

          {rosterLoading ? (
            <LoadingState message="Loading student submission status..." />
          ) : rosterRows.length === 0 ? (
            <EmptyState
              title="No students enrolled"
              description="Add students to this class in Manage Classes."
            />
          ) : (
            <div className="user-list">
              {rosterRows.map(({ student, submission }) => (
                <div key={student?.id} className="user-row">
                  <div className="user-meta">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <strong>{student?.full_name}</strong>
                      <span className="badge badge-role">{student?.register_number}</span>
                      <span className={`badge ${submission ? 'badge-approved' : 'badge-pending'}`}>
                        {submission ? 'Submitted' : 'Not Submitted'}
                      </span>
                    </div>
                    {submission ? (
                      <span className="muted">
                        {submission.file_name} ({formatBytes(submission.size_bytes)}) ·{' '}
                        {formatIST(submission.submitted_at)}
                      </span>
                    ) : (
                      <span className="muted">{student?.email}</span>
                    )}
                  </div>

                  {submission ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => handleDownloadSubmission(submission.storage_path)}
                    >
                      <Download size={14} />
                      Download
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
