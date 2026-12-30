import { useCallback, useEffect, useState } from 'react';
import { BookOpen, ClipboardCheck, Download, FileText, Image, Mic, Plus, Radio, RefreshCw, Trash2, Upload, Users, Video } from 'lucide-react';
import { AssignmentsSection } from '../components/AssignmentsSection';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews';
import { useAuth } from '../hooks/useAuth';
import { formatIST } from '../lib/date';
import {
  createSignedDownloadUrl,
  deleteFileWithStorage,
  formatBytes,
  sanitizeFileName,
} from '../lib/files';
import { indexPdfFile, isPythonApiConfigured } from '../lib/pythonApi';
import { supabase } from '../lib/supabase';

const SEMESTERS = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'];
const BATCHES = ['A Batch', 'B Batch'];

function isPdfNote(fileOrRow) {
  const mime = (fileOrRow?.type || fileOrRow?.mime_type || '').toLowerCase();
  const name = (fileOrRow?.name || fileOrRow?.file_name || '').toLowerCase();
  return mime === 'application/pdf' || name.endsWith('.pdf');
}

function renderNoteIndexBadge(status) {
  if (status === 'indexed') return <span className="badge badge-approved">PDF Indexed</span>;
  if (status === 'no_text') return <span className="badge badge-pending">No searchable text</span>;
  if (status === 'pending') return <span className="badge badge-role">Indexing...</span>;
  if (status === 'failed') return <span className="badge badge-rejected">Index failed</span>;
  return null;
}

export function ClassesPage() {
  const { user, profile, session } = useAuth();
  const [classes, setClasses] = useState([]);
  const [selectedClassId, setSelectedClassId] = useState('');
  const [classSubTab, setClassSubTab] = useState('notes');
  const [myMemberRole, setMyMemberRole] = useState(null);
  const [notes, setNotes] = useState([]);
  const [enrolledStudents, setEnrolledStudents] = useState([]);
  const [loadingStudents, setLoadingStudents] = useState(false);

  const [loadingClasses, setLoadingClasses] = useState(true);
  const [loadingNotes, setLoadingNotes] = useState(false);
  const [error, setError] = useState('');
  const [actionMsg, setActionMsg] = useState('');
  const [wakeMsg, setWakeMsg] = useState('');

  // Teacher upload state
  const [noteTitle, setNoteTitle] = useState('');
  const [noteSemester, setNoteSemester] = useState('');
  const [noteBatch, setNoteBatch] = useState('');
  const [noteFile, setNoteFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState(null);

  // Teacher: create class inline form
  const [showCreateClass, setShowCreateClass] = useState(false);
  const [newClassName, setNewClassName] = useState('');
  const [newClassCode, setNewClassCode] = useState('');
  const [newClassDesc, setNewClassDesc] = useState('');
  const [newClassSemester, setNewClassSemester] = useState('S1');
  const [newClassBatch, setNewClassBatch] = useState('A Batch');
  const [newClassFiles, setNewClassFiles] = useState([]);
  const [creatingClass, setCreatingClass] = useState(false);

  // Semester / Batch filter (for both teachers and students)
  const [filterSemester, setFilterSemester] = useState('ALL');
  const [filterBatch, setFilterBatch] = useState('ALL');

  const loadClasses = useCallback(async () => {
    setLoadingClasses(true);
    setError('');

    let { data, error: clsErr } = await supabase
      .from('classes')
      .select('id, name, code, description, semester, batch, created_at')
      .order('code', { ascending: true });

    if (clsErr && /semester|batch/i.test(clsErr.message || '')) {
      const fallback = await supabase
        .from('classes')
        .select('id, name, code, description, created_at')
        .order('code', { ascending: true });
      data = fallback.data;
      clsErr = fallback.error;
    }

    if (clsErr) {
      setError(clsErr.message || 'Failed to load your classes.');
    } else {
      const list = data || [];
      setClasses(list);
      setSelectedClassId((prev) =>
        prev && list.some((c) => c.id === prev) ? prev : list[0]?.id || ''
      );
    }
    setLoadingClasses(false);
  }, []);

  const loadClassDetails = useCallback(
    async (classId) => {
      if (!classId || !user) {
        setNotes([]);
        setMyMemberRole(null);
        return;
      }

      setLoadingNotes(true);
      setError('');

      const [membershipRes, notesRes] = await Promise.all([
        supabase
          .from('class_members')
          .select('member_role')
          .eq('class_id', classId)
          .eq('user_id', user.id)
          .maybeSingle(),
        supabase
          .from('files')
          .select(
            'id, owner_id, scope, class_id, bucket_id, storage_path, file_name, mime_type, size_bytes, title, index_status, created_at, profiles:owner_id(full_name)'
          )
          .eq('scope', 'note')
          .eq('class_id', classId)
          .order('created_at', { ascending: false }),
      ]);

      if (membershipRes.error) {
        setError(membershipRes.error.message || 'Failed to check class membership.');
      } else {
        setMyMemberRole(membershipRes.data?.member_role || null);
      }

      if (notesRes.error) {
        setError(notesRes.error.message || 'Failed to load class notes.');
      } else {
        setNotes(notesRes.data || []);
      }

      setLoadingStudents(true);
      const { data: rosterData } = await supabase
        .from('class_members')
        .select('id, user_id, member_role, profiles(id, full_name, register_number, email, role)')
        .eq('class_id', classId)
        .eq('member_role', 'student');
      setEnrolledStudents(rosterData || []);
      setLoadingStudents(false);

      setLoadingNotes(false);
    },
    [user]
  );

  useEffect(() => {
    loadClasses();
  }, [loadClasses]);

  // Live Realtime updates when teachers create or update classes
  useEffect(() => {
    const channel = supabase
      .channel('classes-list-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'classes' },
        () => {
          loadClasses();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [loadClasses]);

  useEffect(() => {
    loadClassDetails(selectedClassId);
  }, [selectedClassId, loadClassDetails]);

  // Live Realtime updates when teachers add or remove notes in the selected class
  useEffect(() => {
    if (!selectedClassId) return undefined;

    const channel = supabase
      .channel(`class-notes-${selectedClassId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'files',
          filter: `class_id=eq.${selectedClassId}`,
        },
        () => {
          loadClassDetails(selectedClassId);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [selectedClassId, loadClassDetails]);

  async function triggerNoteIndexing(fileId) {
    if (!isPythonApiConfigured() || !session?.access_token) return;
    setWakeMsg('');
    try {
      const res = await indexPdfFile(fileId, session.access_token, setWakeMsg);
      setWakeMsg('');
      if (res.status === 'no_text') {
        setActionMsg(res.message || 'Uploaded PDF has no searchable text.');
      } else if (res.status === 'indexed') {
        setActionMsg(`Indexed ${res.pages_indexed} page(s) for PDF search.`);
      }
      await loadClassDetails(selectedClassId);
    } catch (err) {
      setWakeMsg('');
      setError(`Note uploaded, but PDF indexing failed: ${err.message}`);
      await loadClassDetails(selectedClassId);
    }
  }

  async function handleUploadNote(e) {
    e.preventDefault();
    if (!noteFile || !selectedClassId) return;
    if (!noteSemester || !noteBatch) {
      setError('Please select both Semester (S1–S6) and Batch (A Batch / B Batch) before uploading.');
      return;
    }

    setError('');
    setActionMsg('');
    setWakeMsg('');
    setUploading(true);

    const safeName = sanitizeFileName(noteFile.name);
    const storagePath = `${selectedClassId}/${Date.now()}_${safeName}`;
    const pdf = isPdfNote(noteFile);
    const finalTitle = `[${noteSemester} | ${noteBatch}] ${noteTitle.trim() || noteFile.name}`;

    try {
      const { error: uploadErr } = await supabase.storage
        .from('notes')
        .upload(storagePath, noteFile, {
          contentType: noteFile.type || 'application/octet-stream',
          upsert: false,
        });

      if (uploadErr) throw uploadErr;

      const { data: inserted, error: insertErr } = await supabase
        .from('files')
        .insert({
          owner_id: user.id,
          scope: 'note',
          class_id: selectedClassId,
          bucket_id: 'notes',
          storage_path: storagePath,
          file_name: noteFile.name,
          mime_type: noteFile.type || 'application/octet-stream',
          size_bytes: noteFile.size,
          title: finalTitle,
          index_status: pdf ? 'pending' : 'not_applicable',
        })
        .select('id')
        .single();

      if (insertErr) {
        // Roll back storage upload if metadata insert fails
        await supabase.storage.from('notes').remove([storagePath]);
        throw insertErr;
      }

      setNoteTitle('');
      setNoteFile(null);
      e.target.reset();
      setActionMsg(`Uploaded "${noteFile.name}".`);
      await loadClassDetails(selectedClassId);

      if (pdf && inserted?.id && isPythonApiConfigured()) {
        await triggerNoteIndexing(inserted.id);
      }
    } catch (err) {
      setError(err.message || 'Failed to upload note.');
    } finally {
      setUploading(false);
    }
  }

  async function handleDownload(note) {
    setBusyId(note.id);
    setError('');
    try {
      const url = await createSignedDownloadUrl(note.bucket_id, note.storage_path, 60);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setError(err.message || 'Could not generate download link.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteNote(note) {
    if (!window.confirm(`Delete note "${note.title || note.file_name}"?`)) return;
    setBusyId(note.id);
    setError('');
    setActionMsg('');

    try {
      await deleteFileWithStorage(note);
      setNotes((prev) => prev.filter((n) => n.id !== note.id));
      setActionMsg(`Deleted "${note.title || note.file_name}".`);
    } catch (err) {
      setError(err.message || 'Failed to delete note.');
    } finally {
      setBusyId(null);
    }
  }

  function handleAddClassMedia(category, fileList) {
    const picked = Array.from(fileList || []);
    if (picked.length === 0) return;
    setNewClassFiles((prev) => [
      ...prev,
      ...picked.map((file) => ({ category, file })),
    ]);
  }

  async function handleCreateClass(e) {
    e.preventDefault();
    if (!user) return;
    const cleanName = newClassName.trim();
    const cleanCode = newClassCode.trim().toUpperCase();
    if (cleanName.length < 2 || cleanCode.length < 2) {
      setError('Class name and code must each be at least 2 characters.');
      return;
    }

    setCreatingClass(true);
    setError('');
    setActionMsg('');

    try {
      const { data: created, error: clsErr } = await supabase
        .from('classes')
        .insert({
          name: cleanName,
          code: cleanCode,
          description: newClassDesc.trim() || null,
          semester: newClassSemester,
          batch: newClassBatch,
          created_by: user.id,
        })
        .select('id, name, code, description, semester, batch, created_at')
        .single();

      if (clsErr) throw clsErr;

      const { error: memErr } = await supabase.from('class_members').insert({
        class_id: created.id,
        user_id: user.id,
        member_role: 'teacher',
      });

      if (memErr) throw memErr;

      let uploadedCount = 0;
      const pdfIds = [];
      for (const item of newClassFiles) {
        const f = item.file;
        const safeName = sanitizeFileName(f.name);
        const storagePath = `${created.id}/${Date.now()}_${uploadedCount}_${safeName}`;
        const pdf = isPdfNote(f);

        const { error: upErr } = await supabase.storage
          .from('notes')
          .upload(storagePath, f, {
            contentType: f.type || 'application/octet-stream',
            upsert: false,
          });
        if (upErr) throw upErr;

        const { data: fileRow, error: fileErr } = await supabase
          .from('files')
          .insert({
            owner_id: user.id,
            scope: 'note',
            class_id: created.id,
            bucket_id: 'notes',
            storage_path: storagePath,
            file_name: f.name,
            mime_type: f.type || 'application/octet-stream',
            size_bytes: f.size,
            title: `${item.category}: ${f.name}`,
            index_status: pdf ? 'pending' : 'not_applicable',
          })
          .select('id')
          .single();

        if (fileErr) {
          await supabase.storage.from('notes').remove([storagePath]);
          throw fileErr;
        }
        uploadedCount += 1;
        if (pdf && fileRow?.id) pdfIds.push(fileRow.id);
      }

      setNewClassName('');
      setNewClassCode('');
      setNewClassDesc('');
      setNewClassFiles([]);
      setShowCreateClass(false);
      setActionMsg(
        uploadedCount > 0
          ? `Created class "${created.code} — ${created.name}" and uploaded ${uploadedCount} file(s).`
          : `Created class "${created.code} — ${created.name}".`
      );
      await loadClasses();
      setSelectedClassId(created.id);

      if (isPythonApiConfigured() && pdfIds.length > 0) {
        for (const id of pdfIds) {
          await triggerNoteIndexing(id);
        }
      }
    } catch (err) {
      setError(err.message || 'Failed to create class.');
    } finally {
      setCreatingClass(false);
    }
  }

  const selectedClass = classes.find((c) => c.id === selectedClassId) || null;
  const isAdmin = profile?.role === 'administrator';
  const isTeacherOrAdmin = profile?.role === 'teacher';
  const effectiveMemberRole = profile?.role === 'teacher' && myMemberRole ? 'teacher' : myMemberRole;
  const canUploadNotes =
    effectiveMemberRole === 'teacher' && profile?.role === 'teacher';

  if (loadingClasses) {
    return (
      <div className="card">
        <LoadingState message="Loading your classes..." />
      </div>
    );
  }

  if (error && classes.length === 0) {
    return (
      <div className="card">
        <ErrorState message={error} onRetry={loadClasses} />
      </div>
    );
  }

  const createClassForm = showCreateClass ? (
    <form
      className="subpanel"
      onSubmit={handleCreateClass}
      style={{ marginBottom: '1rem' }}
    >
      <div className="card-header" style={{ marginBottom: '0.25rem' }}>
        <strong style={{ fontSize: '0.95rem' }}>Create / Upload New Class</strong>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => setShowCreateClass(false)}
        >
          Cancel
        </button>
      </div>
      <div className="grid-2">
        <div className="field">
          <label htmlFor="new-class-name">Class Name</label>
          <input
            id="new-class-name"
            type="text"
            className="input"
            placeholder="e.g. Cloud Computing"
            value={newClassName}
            onChange={(e) => setNewClassName(e.target.value)}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="new-class-code">Class Code</label>
          <input
            id="new-class-code"
            type="text"
            className="input"
            placeholder="e.g. BCA501"
            value={newClassCode}
            onChange={(e) => setNewClassCode(e.target.value)}
            required
          />
        </div>
      </div>
      <div className="grid-2">
        <div className="field">
          <label htmlFor="new-class-semester">Semester</label>
          <select
            id="new-class-semester"
            className="select"
            value={newClassSemester}
            onChange={(e) => setNewClassSemester(e.target.value)}
            required
          >
            {SEMESTERS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="new-class-batch">Batch</label>
          <select
            id="new-class-batch"
            className="select"
            value={newClassBatch}
            onChange={(e) => setNewClassBatch(e.target.value)}
            required
          >
            {BATCHES.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="field">
        <label htmlFor="new-class-desc">Description (optional)</label>
        <input
          id="new-class-desc"
          type="text"
          className="input"
          placeholder="Short overview of this class"
          value={newClassDesc}
          onChange={(e) => setNewClassDesc(e.target.value)}
        />
      </div>
      <div className="field">
        <label>Class Materials (optional)</label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
          <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
            <Video size={14} />
            Upload Videos
            <input
              type="file"
              accept="video/*"
              multiple
              hidden
              onChange={(e) => {
                handleAddClassMedia('Video', e.target.files);
                e.target.value = '';
              }}
            />
          </label>
          <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
            <Image size={14} />
            Upload Photos
            <input
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                handleAddClassMedia('Photo', e.target.files);
                e.target.value = '';
              }}
            />
          </label>
          <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
            <FileText size={14} />
            Upload PDF
            <input
              type="file"
              accept="application/pdf,.pdf"
              multiple
              hidden
              onChange={(e) => {
                handleAddClassMedia('PDF', e.target.files);
                e.target.value = '';
              }}
            />
          </label>
          <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
            <Mic size={14} />
            Upload Audios
            <input
              type="file"
              accept="audio/*"
              multiple
              hidden
              onChange={(e) => {
                handleAddClassMedia('Audio', e.target.files);
                e.target.value = '';
              }}
            />
          </label>
        </div>
        {newClassFiles.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', marginTop: '0.5rem' }}>
            {newClassFiles.map((item, idx) => (
              <div key={`${item.file.name}-${idx}`} className="member-chip">
                <span style={{ fontSize: '0.84rem' }}>
                  <strong>{item.category}:</strong> {item.file.name} ({formatBytes(item.file.size)})
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setNewClassFiles((prev) => prev.filter((_, i) => i !== idx))}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <div>
        <button type="submit" className="btn btn-primary btn-sm" disabled={creatingClass}>
          <Plus size={14} />
          {creatingClass ? 'Creating...' : 'Create Class'}
        </button>
      </div>
    </form>
  ) : null;

  if (classes.length === 0) {
    return (
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Class Spaces</h2>
            <p className="muted" style={{ margin: '0.2rem 0 0' }}>
              {isTeacherOrAdmin
                ? 'Create a class to upload notes and assignments.'
                : 'View shared class notes and materials in real time.'}
            </p>
          </div>
          {isTeacherOrAdmin ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  setError('');
                  setShowCreateClass((prev) => !prev);
                }}
              >
                <Plus size={14} />
                Upload Classes
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  setError('Please create or select a class first before uploading an assignment.')
                }
              >
                <ClipboardCheck size={14} />
                Upload Assignment
              </button>
            </div>
          ) : null}
        </div>

        {actionMsg ? <div className="alert alert-success">{actionMsg}</div> : null}
        {error ? <div className="alert alert-error">{error}</div> : null}
        {createClassForm}

        <EmptyState
          title="No classes assigned yet"
          description={
            isTeacherOrAdmin
              ? 'Click "Upload Classes" above to create your first class, or ask an administrator to enroll you.'
              : 'Ask your department admin to enroll you in a class.'
          }
        />
      </div>
    );
  }

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h2 className="card-title">Class Spaces</h2>
          <p className="muted" style={{ margin: '0.2rem 0 0' }}>
            View shared class notes and materials in real time.
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
          {isTeacherOrAdmin ? (
            <>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  setError('');
                  setShowCreateClass((prev) => !prev);
                }}
              >
                <Plus size={14} />
                Upload Classes
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setClassSubTab('assignments')}
              >
                <ClipboardCheck size={14} />
                Upload Assignment
              </button>
            </>
          ) : null}
          <span className="badge badge-approved" style={{ gap: '0.3rem' }}>
            <Radio size={12} />
            Live
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => loadClassDetails(selectedClassId)}
          >
            <RefreshCw size={14} />
            Refresh
          </button>
        </div>
      </div>

      {wakeMsg ? <div className="alert alert-info">{wakeMsg}</div> : null}
      {actionMsg ? <div className="alert alert-success">{actionMsg}</div> : null}
      {error ? <div className="alert alert-error">{error}</div> : null}
      {createClassForm}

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
              <div style={{ marginBottom: '1rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <h3 className="card-title">
                    {selectedClass.code} — {selectedClass.name}
                  </h3>
                  {effectiveMemberRole ? (
                    <span className="badge badge-role">{effectiveMemberRole}</span>
                  ) : profile?.role === 'administrator' ? (
                    <span className="badge badge-role">Admin view</span>
                  ) : null}
                </div>
                {selectedClass.description ? (
                  <p className="muted" style={{ margin: '0.25rem 0 0' }}>
                    {selectedClass.description}
                  </p>
                ) : null}

                <div className="pill-group" style={{ marginTop: '0.75rem' }}>
                  <button
                    type="button"
                    className={`pill ${classSubTab === 'notes' ? 'active' : ''}`}
                    onClick={() => setClassSubTab('notes')}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                  >
                    <FileText size={14} />
                    Class Notes
                  </button>
                  <button
                    type="button"
                    className={`pill ${classSubTab === 'assignments' ? 'active' : ''}`}
                    onClick={() => setClassSubTab('assignments')}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                  >
                    <ClipboardCheck size={14} />
                    Assignments
                  </button>
                  {isTeacherOrAdmin || isAdmin ? (
                    <button
                      type="button"
                      className={`pill ${classSubTab === 'students' ? 'active' : ''}`}
                      onClick={() => setClassSubTab('students')}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                    >
                      <Users size={14} />
                      Students ({enrolledStudents.length})
                    </button>
                  ) : null}
                </div>
              </div>

              {classSubTab === 'students' ? (
                loadingStudents ? (
                  <LoadingState message="Loading enrolled students..." />
                ) : enrolledStudents.length === 0 ? (
                  <EmptyState
                    title="No students enrolled yet"
                    description="Ask an administrator to enroll students into this class."
                  />
                ) : (
                  <div className="user-list">
                    {enrolledStudents.map((row) => (
                      <div key={row.id} className="user-row">
                        <div className="user-meta">
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                            <strong>{row.profiles?.full_name || 'Student'}</strong>
                            {row.profiles?.register_number ? (
                              <span className="badge badge-role">{row.profiles.register_number}</span>
                            ) : null}
                          </div>
                          <span className="muted">{row.profiles?.email || 'No email'}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              ) : classSubTab === 'assignments' ? (
                <AssignmentsSection
                  classId={selectedClass.id}
                  isClassTeacher={canUploadNotes}
                  isClassStudent={effectiveMemberRole === 'student'}
                />
              ) : (
                <>
                  {canUploadNotes ? (
                <form className="subpanel form-stack" onSubmit={handleUploadNote} style={{ marginBottom: '1rem' }}>
                  <strong>Upload Class Note</strong>
                  <div className="grid-2">
                    <div className="field">
                      <label htmlFor="note-semester">Semester *</label>
                      <select
                        id="note-semester"
                        className="select"
                        value={noteSemester}
                        onChange={(e) => setNoteSemester(e.target.value)}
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
                      <label htmlFor="note-batch">Batch *</label>
                      <select
                        id="note-batch"
                        className="select"
                        value={noteBatch}
                        onChange={(e) => setNoteBatch(e.target.value)}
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
                  <div className="field">
                    <label htmlFor="note-title">Title (Optional)</label>
                    <input
                      id="note-title"
                      type="text"
                      className="input"
                      placeholder="e.g. Unit 2 - Virtualization Slides"
                      value={noteTitle}
                      onChange={(e) => setNoteTitle(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="note-file">File (Max 25 MB)</label>
                    <input
                      id="note-file"
                      type="file"
                      className="input"
                      onChange={(e) => setNoteFile(e.target.files?.[0] || null)}
                      required
                    />
                  </div>
                  <div>
                    <button
                      type="submit"
                      className="btn btn-primary btn-sm"
                      disabled={uploading || !noteFile || !noteSemester || !noteBatch}
                    >
                      <Upload size={14} />
                      {uploading ? 'Uploading...' : 'Upload Note'}
                    </button>
                  </div>
                </form>
              ) : null}

              <div className="filter-bar" style={{ marginBottom: '0.75rem' }}>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                  <select
                    className="select"
                    style={{ width: 'auto', minHeight: '36px' }}
                    value={filterSemester}
                    onChange={(e) => setFilterSemester(e.target.value)}
                  >
                    <option value="ALL">
                      {profile?.role === 'student' ? 'Select Semester' : 'All Semesters'}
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
                    value={filterBatch}
                    onChange={(e) => setFilterBatch(e.target.value)}
                  >
                    <option value="ALL">
                      {profile?.role === 'student' ? 'Select Batch' : 'All Batches'}
                    </option>
                    {BATCHES.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {(() => {
                const isStudent = profile?.role === 'student';
                const missingStudentSelection =
                  isStudent && (filterSemester === 'ALL' || filterBatch === 'ALL');
                const visibleNotes = missingStudentSelection
                  ? []
                  : notes.filter((n) => {
                      const t = (n.title || '').toUpperCase();
                      if (filterSemester !== 'ALL' && !t.includes(`[${filterSemester}`)) return false;
                      if (filterBatch !== 'ALL' && !t.includes(`${filterBatch.toUpperCase()}]`)) return false;
                      return true;
                    });

                return (
                  <>
              <h4 style={{ margin: '0 0 0.65rem', fontSize: '0.98rem' }}>
                Class Notes ({visibleNotes.length})
              </h4>

              {loadingNotes ? (
                <LoadingState message="Loading notes..." />
              ) : missingStudentSelection ? (
                <EmptyState
                  title="Select your Semester & Batch"
                  description="Choose both your Semester (S1–S6) and Batch (A Batch / B Batch) above to view your notes."
                />
              ) : visibleNotes.length === 0 ? (
                <EmptyState
                  title="No notes found for this Semester & Batch"
                  description={
                    canUploadNotes
                      ? 'Use the form above to upload a note for this Semester and Batch.'
                      : 'Check that you selected the correct Semester and Batch.'
                  }
                />
              ) : (
                <div className="user-list">
                  {visibleNotes.map((note) => {
                    const canDelete = note.owner_id === user?.id || profile?.role === 'administrator';
                    const isBusy = busyId === note.id;

                    return (
                      <div key={note.id} className="user-row">
                        <div className="user-meta">
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                            <FileText size={16} color="var(--primary)" />
                            {(() => {
                              const rawTitle = note.title || note.file_name;
                              const m = rawTitle.match(/^\[(S[1-6])\s*\|\s*(A Batch|B Batch)\]\s*(.*)$/i);
                              if (!m) return <strong>{rawTitle}</strong>;
                              return (
                                <>
                                  <strong>{m[3] || note.file_name}</strong>
                                  <span className="badge badge-role">{m[1].toUpperCase()}</span>
                                  <span className="badge badge-role">{m[2]}</span>
                                </>
                              );
                            })()}
                            {renderNoteIndexBadge(note.index_status)}
                          </div>
                          <span className="muted">
                            {note.title ? `${note.file_name} · ` : ''}
                            {formatBytes(note.size_bytes)} · By {note.profiles?.full_name || 'Teacher'} ·{' '}
                            {formatIST(note.created_at)}
                          </span>
                        </div>

                        <div className="user-actions">
                          {canUploadNotes &&
                          isPdfNote(note) &&
                          (note.index_status === 'failed' || note.index_status === 'pending') ? (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => triggerNoteIndexing(note.id)}
                            >
                              Re-index PDF
                            </button>
                          ) : null}

                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={isBusy}
                            onClick={() => handleDownload(note)}
                          >
                            <Download size={14} />
                            Download
                          </button>

                          {canDelete ? (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={isBusy}
                              onClick={() => handleDeleteNote(note)}
                            >
                              <Trash2 size={14} />
                              Delete
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
                  </>
                );
              })()}
                </>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
