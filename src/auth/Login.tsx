import { Eye, EyeOff, LockKeyhole, Mail } from 'lucide-react'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { AuthFrame } from '../components/AuthFrame'
import { Notice } from '../components/Notice'
import { isConfigured, supabase } from '../lib/supabase'

type Mode = 'signin' | 'signup' | 'magic'

const copy = {
  signin: { title: 'Welcome back', detail: 'Sign in to manage your products and orders.', button: 'Sign in' },
  signup: { title: 'Create an account', detail: 'Start sharing checkout links for your shop.', button: 'Create account' },
  magic: { title: 'Sign in with a link', detail: 'We’ll send a one-time sign-in link to your inbox.', button: 'Email me a link' },
}

export function Login() {
  const [mode, setMode] = useState<Mode>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  function switchMode(nextMode: Mode) {
    setMode(nextMode)
    setError('')
    setSuccess('')
    setPassword('')
    setShowPassword(false)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!isConfigured || pending) return
    setPending(true)
    setError('')
    setSuccess('')
    const loginUrl = `${window.location.origin}/login`
    const credentials = { email: email.trim(), password }

    try {
      if (mode === 'magic') {
        const { error: authError } = await supabase.auth.signInWithOtp({
          email: credentials.email,
          options: { emailRedirectTo: loginUrl },
        })
        if (authError) throw authError
        setSuccess('Check your inbox for your sign-in link.')
      } else if (mode === 'signup') {
        const { data, error: authError } = await supabase.auth.signUp({
          ...credentials,
          options: { emailRedirectTo: loginUrl },
        })
        if (authError) throw authError
        if (!data.session) setSuccess('Check your inbox and confirm your email to continue.')
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword(credentials)
        if (authError) throw authError
      }
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Could not sign in. Please try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <AuthFrame>
      <div className="auth-card">
        <header className="auth-heading">
          <span className="auth-intro">Seller workspace</span>
          <h1>{copy[mode].title}</h1>
          <p>{copy[mode].detail}</p>
        </header>
        {!isConfigured && <Notice>Connect a Supabase project to enable sign-in. See the workspace README for setup.</Notice>}
        {error && <Notice tone="error">{error}</Notice>}
        {success && <Notice tone="success">{success}</Notice>}
        <form className="auth-form" onSubmit={submit}>
          <label className="field">
            <span>Email address</span>
            <div className="input-with-icon"><Mail size={17} aria-hidden="true" />
              <input name="email" type="email" autoComplete="email" placeholder="you@yourshop.co.za"
                value={email} onChange={(event) => setEmail(event.target.value)} required />
            </div>
          </label>
          {mode !== 'magic' && (
            <div className="field">
              <label htmlFor="seller-password">Password</label>
              <div className="input-with-icon password-field"><LockKeyhole size={17} aria-hidden="true" />
                <input id="seller-password" name="password" type={showPassword ? 'text' : 'password'}
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  placeholder={mode === 'signup' ? 'At least 8 characters' : 'Enter your password'}
                  value={password} onChange={(event) => setPassword(event.target.value)}
                  minLength={mode === 'signup' ? 8 : undefined} required />
                <button type="button" className="input-action"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword(!showPassword)}>
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>
          )}
          <button className="button button-primary" type="submit" disabled={!isConfigured || pending}>
            {pending ? 'Please wait…' : copy[mode].button}
          </button>
        </form>
        {mode !== 'magic' && <>
          <div className="auth-divider"><span>or</span></div>
          <button type="button" className="button button-secondary auth-alternate" disabled={pending} onClick={() => switchMode('magic')}>
            <Mail size={18} aria-hidden="true" /> Continue with an email link
          </button>
        </>}
        <p className="auth-switch">
          {mode === 'signin' ? 'New to LinkDrop?' : 'Already have an account?'}{' '}
          <button type="button" className="text-button" disabled={pending} onClick={() => switchMode(mode === 'signin' ? 'signup' : 'signin')}>
            {mode === 'signin' ? 'Create an account' : 'Sign in'}
          </button>
        </p>
      </div>
    </AuthFrame>
  )
}
