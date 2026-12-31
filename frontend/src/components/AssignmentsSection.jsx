import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  Download,
  ImagePlus,
  Plus,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { EmptyState, ErrorState, LoadingState } from './StateViews';
import { useAuth } from '../hooks/useAuth';
import { formatIST, istInputToUtcIso } from '../lib/date';
import { createSignedDownloadUrl, formatBytes, sanitizeFileName } from '../lib/files';
import { supabase } from '../lib/supabase';

const SEMESTERS = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'];
const BATCHES = ['A Batch', 'B Batch'];
const TITLE_TAG_REGEX = /^\[(S[1-6])\s*\|\s*(A Batch|B Batch)\]\s*(.*)$/i;
const PHOTOS_MARKER_REGEX = /\n?<!--PHOTOS:(.*?)-->\s*$/s;

function isSchemaColumnError(err) {
  const msg = err?.message || '';
  return (
    err?.code === '42703' ||
    err?.code === 'PGRST204' ||
    /semester|batch|question_photos/i.test(msg)
  );
}

function parseAssignmentMeta(assignment) {
  const rawTitle = assignment?.title || '';
  const titleMatch = rawTitle.match(TITLE_TAG_REGEX);

  const semester = assignment?.semester || (titleMatch ? titleMatch[1].toUpperCase() : '');
  const batch = assignment?.batch || (titleMatch ? titleMatch[2] : '');
  const displayTitle = titleMatch ? titleMatch[3] || rawTitle : rawTitle;

  const rawDesc = assignment?.description || '';
  const photoMatch = rawDesc.match(PHOTOS_MARKER_REGEX);
  let markerPhotos = [];
  if (photoMatch) {
    try {
      const parsed = JSON.parse(photoMatch[1]);
      if (Array.isArray(parsed)) markerPhotos = parsed;
    } catch {
      markerPhotos = [];
    }
  }

  const cleanDescription = rawDesc.replace(PHOTOS_MARKER_REGEX, '').trim();
  const columnPhotos = Array.isArray(assignment?.question_photos)
    ? assignment.question_photos.filter(Boolean)
    : [];
  const photoPaths = columnPhotos.length > 0 ? columnPhotos : markerPhotos;

  return { semester, batch, displayTitle, cleanDescription, photoPaths };
}

export function AssignmentsSection({ classId, isClassTeacher, isClassStudent }) {
  const { user, profile } = useAuth();
  const isAdmin = profile?.role === 'administrator';

  const [assignments, setAssignments] = useState([]);
  const [photoUrls, setPhotoUrls] = useState({});
  const [mySubmissions, setMySubmissions] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionMsg, setActionMsg] = useState('');

  // Teacher: create assignment form
  const [semester, setSemester] = useState('');
  const [batch, setBatch] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [deadlineIst, setDeadlineIst] = useState('');
  const [questionPhotos, setQuestionPhotos] = useState([]);
  const [creating, setCreating] = useState(false);

  // Filter state (mirrors Class Notes semester & batch filtering)
  const [filterSemester, setFilterSemester] = useState('ALL');
  const [filterBatch, setFilterBatch] = useState('ALL');

  // Student: per-assignment selected file & upload state
  const [selectedFiles, setSelectedFiles] = useState({});
  const [uploadingId, setUploadingId] = useState(null);

  // Teacher/Admin: inspect submissions for an assignment
  const [inspectAssignment, setInspectAssignment] = useState(null);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [rosterRows, setRosterRows] = useState([]);

  const signQuestionPhotoUrls = useCallback(async (list) => {
    const allPaths = Array.from(
      new Set(list.flatMap((a) => parseAssignmentMeta(a).photoPaths))
    );
    if (allPaths.length === 0) {
      setPhotoUrls({});
      return;
    }

    const { data, error: signErr } = await supabase.storage
      .from('notes')
      .createSignedUrls(allPaths, 3600);

    if (signErr || !data) return;

    const map = {};
    for (const item of data) {
      if (item.path && item.signedUrl) {
        map[item.path] = item.signedUrl;
      }
    }
    setPhotoUrls(map);
  }, []);

  const loadAssignments = useCallback(async () => {
    if (!classId || !user) return;
    setLoading(true);
    setError('');

    let { data, error: fetchErr } = await supabase
      .from('assignments')
      .select(
        'id, class_id, created_by, title, description, deadline, semester, batch, question_photos, created_at'
      )
      .eq('class_id', classId)
      .order('deadline', { ascending: true });

    if (fetchErr && isSchemaColumnError(fetchErr)) {
      const fallback = await supabase
        .from('assignments')
        .select('id, class_id, created_by, title, description, deadline, created_at')
        .eq('class_id', classId)
        .order('deadline', { ascending: true });
      data = fallback.data;
      fetchErr = fallback.error;
    }

    if (fetchErr) {
      setError(fetchErr.message || 'Failed to load assignments.');
      setLoading(false);
      return;
    }

    const list = data || [];
    setAssignments(list);
    await signQuestionPhotoUrls(list);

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
  }, [classId, user, isClassStudent, signQuestionPhotoUrls]);

  useEffect(() => {
    setInspectAssignment(null);
    loadAssignments();
  }, [loadAssignments]);

  const questionPhotosRef = useRef([]);
  questionPhotosRef.current = questionPhotos;

  useEffect(() => {
    return () => {
      for (const item of questionPhotosRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  function handleSelectQuestionPhotos(fileList) {
    const picked = Array.from(fileList || []).filter((f) => f.type.startsWith('image/'));
    if (picked.length === 0) return;

    setQuestionPhotos((prev) => [
      ...prev,
      ...picked.map((file) => ({
        file,
        previewUrl: URL.createObjectURL(file),
      })),
    ]);
  }

  function handleRemoveQuestionPhoto(index) {
    setQuestionPhotos((prev) => {
      const target = prev[index];
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((_, idx) => idx !== index);
    });
  }

  async function handleCreateAssignment(e) {
    e.preventDefault();
    setError('');
    setActionMsg('');

    const cleanTitle = title.trim();
    const cleanDesc = description.trim();
    const utcDeadline = istInputToUtcIso(deadlineIst);

    if (!semester || !batch) {
      setError('Please select both Semester (S1–S6) and Batch (A Batch / B Batch).');
      return;
    }
    if (cleanTitle.length < 2) {
      setError('Assignment title must be at least 2 characters.');
      return;
    }
    if (!utcDeadline) {
      setError('Please select a valid deadline in IST.');
      return;
    }

    setCreating(true);
    const uploadedPaths = [];

    try {
      for (let i = 0; i < questionPhotos.length; i += 1) {
        const file = questionPhotos[i].file;
        const safeName = sanitizeFileName(file.name);
        const storagePath = `${classId}/assignments/${Date.now()}_${i}_${safeName}`;

        const { error: upErr } = await supabase.storage
          .from('notes')
          .upload(storagePath, file, {
            contentType: file.type || 'image/jpeg',
            upsert: false,
          });

        if (upErr) throw upErr;
        uploadedPaths.push(storagePath);
      }

      let { data, error: insertErr } = await supabase
        .from('assignments')
        .insert({
          class_id: classId,
          created_by: user.id,
          title: cleanTitle,
          description: cleanDesc || null,
          deadline: utcDeadline,
          semester,
          batch,
          question_photos: uploadedPaths,
        })
        .select(
          'id, class_id, created_by, title, description, deadline, semester, batch, question_photos, created_at'
        )
        .single();

      if (insertErr && isSchemaColumnError(insertErr)) {
        const descWithMarker =
          uploadedPaths.length > 0
            ? `${cleanDesc ? `${cleanDesc}\n` : ''}<!--PHOTOS:${JSON.stringify(uploadedPaths)}-->`
            : cleanDesc || null;

        const fallbackRes = await supabase
          .from('assignments')
          .insert({
            class_id: classId,
            created_by: user.id,
            title: `[${semester} | ${batch}] ${cleanTitle}`,
            description: descWithMarker,
            deadline: utcDeadline,
          })
          .select('id, class_id, created_by, title, description, deadline, created_at')
          .single();

        data = fallbackRes.data;
        insertErr = fallbackRes.error;
      }

      if (insertErr) {
        if (uploadedPaths.length > 0) {
          await supabase.storage.from('notes').remove(uploadedPaths);
        }
        throw insertErr;
      }

      if (data) {
        const nextList = [...assignments, data].sort(
          (a, b) => new Date(a.deadline) - new Date(b.deadline)
        );
        setAssignments(nextList);
        await signQuestionPhotoUrls(nextList);
        setTitle('');
        setDescription('');
        setDeadlineIst('');
        for (const item of questionPhotos) {
          URL.revokeObjectURL(item.previewUrl);
        }
        setQuestionPhotos([]);
        setActionMsg(
          uploadedPaths.length > 0
            ? `Created assignment "${cleanTitle}" (${semester} · ${batch}) with ${uploadedPaths.length} photo(s).`
            : `Created assignment "${cleanTitle}" (${semester} · ${batch}).`
        );
      }
    } catch (err) {
      if (uploadedPaths.length > 0) {
        await supabase.storage.from('notes').remove(uploadedPaths);
      }
      setError(err.message || 'Failed to create assignment.');
    } finally {
      setCreating(false);
    }
  }

  async function handleDeleteAssignment(assignment) {
    const meta = parseAssignmentMeta(assignment);
    if (!window.confirm(`Delete assignment "${meta.displayTitle}" and all its submissions?`)) {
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

    if (meta.photoPaths.length > 0) {
      await supabase.storage.from('notes').remove(meta.photoPaths);
    }

    setAssignments((prev) => prev.filter((a) => a.id !== assignment.id));
    if (inspectAssignment?.id === assignment.id) {
      setInspectAssignment(null);
    }
    setActionMsg(`Deleted assignment "${meta.displayTitle}".`);
  }

  async function handleStudentSubmit(e, assignment) {
    e.preventDefault();
    const file = selectedFiles[assignment.id];
    if (!file) return;

    const meta = parseAssignmentMeta(assignment);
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
      setActionMsg(`Submitted "${file.name}" for ${meta.displayTitle}.`);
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

  const isStudent = profile?.role === 'student';
  const missingStudentSelection =
    isStudent && (filterSemester === 'ALL' || filterBatch === 'ALL');

  const visibleAssignments = useMemo(() => {
    if (missingStudentSelection) return [];
    return assignments.filter((a) => {
      const meta = parseAssignmentMeta(a);
      if (filterSemester !== 'ALL' && meta.semester !== filterSemester) return false;
      if (filterBatch !== 'ALL' && meta.batch.toUpperCase() !== filterBatch.toUpperCase()) {
        return false;
      }
      return true;
    });
  }, [assignments, filterSemester, filterBatch, missingStudentSelection]);

  const submittedCount = rosterRows.filter((r) => Boolean(r.submission)).length;
  const inspectMeta = inspectAssignment ? parseAssignmentMeta(inspectAssignment) : null;

  return (
    <div className="form-stack">
      {actionMsg ? <div className="alert alert-success">{actionMsg}</div> : null}
      {error ? <div className="alert alert-error">{error}</div> : null}

      {isClassTeacher ? (
        <form className="subpanel form-stack" onSubmit={handleCreateAssignment}>
          <strong>Create Assignment Drop Box</strong>

          <div className="grid-2">
            <div className="field">
              <label htmlFor="assign-semester">Semester *</label>
              <select
                id="assign-semester"
                className="select"
                value={semester}
                onChange={(e) => setSemester(e.target.value)}
                required
              >
                <option value="">Select Semester</option>
                {SEMESTERS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="assign-batch">Batch *</label>
              <select
                id="assign-batch"
                className="select"
                value={batch}
                onChange={(e) => setBatch(e.target.value)}
                required
              >
                <option value="">Select Batch</option>
                {BATCHES.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid-2">
            <div className="field">
              <label htmlFor="assign-title">Title *</label>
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
              <label htmlFor="assign-deadline">Deadline (IST — Asia/Kolkata) *</label>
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
            <label htmlFor="assign-desc">Instructions / Question Text (Optional)</label>
            <input
              id="assign-desc"
              type="text"
              className="input"
              placeholder="Write question details or submission instructions"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="field">
            <label>Upload Question Photos (Optional)</label>
            <div className="photo-upload-box">
              <label className="photo-upload-trigger">
                <ImagePlus size={18} color="var(--primary)" />
                <span>Choose Question Photo(s)</span>
                <span className="muted">PNG, JPG, WEBP — multiple allowed</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  onChange={(e) => {
                    handleSelectQuestionPhotos(e.target.files);
                    e.target.value = '';
                  }}
                />
              </label>

              {questionPhotos.length > 0 ? (
                <div className="photo-preview-grid">
                  {questionPhotos.map((item, idx) => (
                    <div key={`${item.file.name}-${idx}`} className="photo-thumb-card">
                      <img src={item.previewUrl} alt={item.file.name} />
                      <div className="photo-thumb-meta">
                        <span title={item.file.name}>{item.file.name}</span>
                        <span className="muted">{formatBytes(item.file.size)}</span>
                      </div>
                      <button
                        type="button"
                        className="photo-remove-btn"
                        aria-label={`Remove ${item.file.name}`}
                        onClick={() => handleRemoveQuestionPhoto(idx)}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </div>

          <div>
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={creating || !semester || !batch}
            >
              <Plus size={14} />
              {creating ? 'Creating...' : 'Create Assignment'}
            </button>
          </div>
        </form>
      ) : null}

      <div className="filter-bar" style={{ marginBottom: 0 }}>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <select
            className="select"
            style={{ width: 'auto', minHeight: '36px' }}
            aria-label="Filter assignments by semester"
            value={filterSemester}
            onChange={(e) => setFilterSemester(e.target.value)}
          >
            <option value="ALL">
              {isStudent ? 'Select Semester' : 'All Semesters'}
            </option>
            {SEMESTERS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            className="select"
            style={{ width: 'auto', minHeight: '36px' }}
            aria-label="Filter assignments by batch"
            value={filterBatch}
            onChange={(e) => setFilterBatch(e.target.value)}
          >
            <option value="ALL">
              {isStudent ? 'Select Batch' : 'All Batches'}
            </option>
            {BATCHES.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading ? (
        <LoadingState message="Loading assignments..." />
      ) : error && assignments.length === 0 ? (
        <ErrorState message={error} onRetry={loadAssignments} />
      ) : missingStudentSelection ? (
        <EmptyState
          title="Select your Semester & Batch"
          description="Choose both your Semester (S1–S6) and Batch (A Batch / B Batch) above to view assignments."
        />
      ) : visibleAssignments.length === 0 ? (
        <EmptyState
          title="No assignments found for this Semester & Batch"
          description={
            isClassTeacher
              ? 'Create an assignment above for this Semester and Batch.'
              : 'Check that you selected the correct Semester and Batch.'
          }
        />
      ) : (
        <div className="user-list">
          {visibleAssignments.map((a) => {
            const meta = parseAssignmentMeta(a);
            const isPastDeadline = Date.now() > new Date(a.deadline).getTime();
            const mySub = mySubmissions[a.id];

            return (
              <div key={a.id} className="subpanel">
                <div className="card-header" style={{ marginBottom: 0 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                      <strong>{meta.displayTitle}</strong>
                      {meta.semester ? <span className="badge badge-role">{meta.semester}</span> : null}
                      {meta.batch ? <span className="badge badge-role">{meta.batch}</span> : null}
                      <span className={`badge ${isPastDeadline ? 'badge-rejected' : 'badge-approved'}`}>
                        {isPastDeadline ? 'Closed' : 'Open'}
                      </span>
                    </div>
                    {meta.cleanDescription ? (
                      <p className="muted" style={{ margin: '0.25rem 0 0' }}>
                        {meta.cleanDescription}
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

                {meta.photoPaths.length > 0 ? (
                  <div className="question-photo-section">
                    <span className="muted" style={{ fontWeight: 600 }}>
                      Question Photos ({meta.photoPaths.length})
                    </span>
                    <div className="question-photo-grid">
                      {meta.photoPaths.map((path, idx) => {
                        const signedUrl = photoUrls[path];
                        return signedUrl ? (
                          <a
                            key={path}
                            href={signedUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="question-photo-card"
                            title="Open full size"
                          >
                            <img src={signedUrl} alt={`Question photo ${idx + 1}`} />
                          </a>
                        ) : (
                          <div key={path} className="question-photo-placeholder">
                            Loading photo...
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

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
                          aria-label={`Upload submission for ${meta.displayTitle}`}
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
                Submissions: {inspectMeta?.displayTitle}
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
