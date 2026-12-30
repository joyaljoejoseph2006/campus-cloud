import { useState } from 'react';
import { Cloud } from 'lucide-react';
import { supabase } from '../lib/supabase';

export function AuthPage() {
  const [mode, setMode] = useState('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [registerNumber, setRegisterNumber] = useState('');
  const [role, setRole] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  function switchMode(nextMode) {
    setMode(nextMode);
    setError('');
    setInfo('');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setInfo('');

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setError('Please enter your college e-mail and password.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'signin') {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (signInError) throw signInError;
      } else {
        const cleanName = fullName.trim();
        const cleanRegNo = registerNumber.trim().toUpperCase();

        if (cleanName.length < 2) {
          throw new Error('Full name must be at least 2 characters.');
        }
        if (cleanRegNo.length < 2) {
          throw new Error('Register number must be at least 2 characters.');
        }
        if (role !== 'student' && role !== 'teacher') {
          throw new Error('Please select a role (Student or Teacher).');
        }
        if (password.length < 6) {
          throw new Error('Password must be at least 6 characters.');
        }

        const { data, error: signUpError } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            data: {
              full_name: cleanName,
              register_number: cleanRegNo,
              role,
            },
          },
        });

        if (signUpError) {
          if (signUpError.message?.toLowerCase().includes('database error saving new user')) {
            throw new Error(
              'Registration failed. That register number or e-mail may already be in use.'
            );
          }
          throw signUpError;
        }

        if (!data.session) {
          setInfo(
            'Account created! If e-mail confirmation is enabled in Supabase, confirm your e-mail and then sign in.'
          );
        }
      }
    } catch (err) {
      setError(err.message || 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-wrapper">
      <div className="card auth-card">
        <div className="brand" style={{ justifyContent: 'center', marginBottom: '0.35rem' }}>
          <span className="brand-icon">
            <Cloud size={26} />
          </span>
          <span style={{ fontSize: '1.35rem' }}>CampusCloud</span>
        </div>
        <p className="muted" style={{ textAlign: 'center', marginTop: 0, marginBottom: '1rem' }}>
          BCA Department File-Sharing Portal
        </p>

        <div className="segmented" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signin'}
            className={mode === 'signin' ? 'active' : ''}
            onClick={() => switchMode('signin')}
          >
            Sign In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            className={mode === 'signup' ? 'active' : ''}
            onClick={() => switchMode('signup')}
          >
            Sign Up
          </button>
        </div>

        {error ? <div className="alert alert-error">{error}</div> : null}
        {info ? <div className="alert alert-info">{info}</div> : null}

        <form className="form-stack" onSubmit={handleSubmit}>
          {mode === 'signup' ? (
            <>
              <div className="field">
                <label htmlFor="full-name">Full Name</label>
                <input
                  id="full-name"
                  type="text"
                  className="input"
                  placeholder="e.g. Ananya Nair"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="register-number">Register Number (Unique)</label>
                <input
                  id="register-number"
                  type="text"
                  className="input"
                  placeholder="e.g. BCA24001"
                  value={registerNumber}
                  onChange={(e) => setRegisterNumber(e.target.value)}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="role">Role</label>
                <select
                  id="role"
                  className="select"
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  required
                >
                  <option value="" disabled>
                    Select role
                  </option>
                  <option value="student">Student</option>
                  <option value="teacher">Teacher</option>
                </select>
              </div>
            </>
          ) : null}

          <div className="field">
            <label htmlFor="email">College E-mail</label>
            <input
              id="email"
              type="email"
              className="input"
              placeholder="name@college.edu"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div className="field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              className="input"
              placeholder="Minimum 6 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={6}
            />
          </div>

          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting
              ? mode === 'signin'
                ? 'Signing in...'
                : 'Creating account...'
              : mode === 'signin'
              ? 'Sign In'
              : 'Create Account'}
          </button>
        </form>
      </div>
    </div>
  );
}
