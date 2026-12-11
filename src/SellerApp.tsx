import { LayoutDashboard, LogOut, Moon, PackageOpen, Settings, Sun } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom'
import { Login } from './auth/Login'
import { Onboarding } from './auth/Onboarding'
import { ShopSettings } from './seller/ShopSettings'
import { Brand } from './components/Brand'
import { Loading, Notice } from './components/Notice'
import { isConfigured, supabase } from './lib/supabase'
import type { Merchant } from './lib/types'

const Dashboard = lazy(async () => ({ default: (await import('./seller/Dashboard')).Dashboard }))
const Products = lazy(async () => ({ default: (await import('./seller/Products')).Products }))
const themeStorageKey = 'linkdrop-seller-theme'

function readSellerTheme(): 'light' | 'dark' {
  try {
    return window.localStorage.getItem(themeStorageKey) === 'dark' ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

export function SellerApp() {
  const [session, setSession] = useState<Session | null | undefined>(isConfigured ? undefined : null)

  useEffect(() => {
    if (!isConfigured) return
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => setSession(nextSession))
    return () => data.subscription.unsubscribe()
  }, [])

  if (session === undefined) return <Loading label="Opening seller workspace…" />
  if (session) return <MerchantGate key={session.user.id} userId={session.user.id} />
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  )
}

function MerchantGate({ userId }: { userId: string }) {
  const [merchant, setMerchant] = useState<Merchant | null | undefined>(undefined)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const navigate = useNavigate()

  useEffect(() => {
    let cancelled = false
    void supabase.from('merchants').select('*').eq('id', userId).maybeSingle().then((result) => {
      if (cancelled) return
      if (result.error) setError(true)
      else setMerchant(result.data)
    })
    return () => { cancelled = true }
  }, [userId, attempt])

  if (error) return (
    <main className="centered-page">
      <Brand />
      <Notice tone="error">Could not load your shop.</Notice>
      <button className="button button-primary" onClick={() => {
        setError(false)
        setAttempt((count) => count + 1)
      }}>Try again</button>
    </main>
  )
  if (merchant === undefined) return <Loading label="Loading your shop…" />
  if (!merchant) return (
    <Routes>
      <Route path="/onboarding" element={<Onboarding userId={userId} onComplete={(shop) => {
        setMerchant(shop)
        navigate('/dashboard', { replace: true })
      }} />} />
      <Route path="*" element={<Navigate to="/onboarding" replace />} />
    </Routes>
  )
  return <SellerShell merchant={merchant} updateMerchant={setMerchant} />
}

function SellerShell({ merchant, updateMerchant }: { merchant: Merchant; updateMerchant: (merchant: Merchant) => void }) {
  const [theme, setTheme] = useState(readSellerTheme)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState(false)
  const initials = merchant.business_name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase()).join('')

  function toggleTheme() {
    const nextTheme = theme === 'dark' ? 'light' : 'dark'
    setTheme(nextTheme)
    try {
      window.localStorage.setItem(themeStorageKey, nextTheme)
    } catch {
      // The current page can still switch themes when browser storage is unavailable.
    }
  }

  async function signOut() {
    setSigningOut(true)
    setSignOutError(false)
    const { error } = await supabase.auth.signOut()
    if (error) {
      setSignOutError(true)
      setSigningOut(false)
    }
  }

  return (
    <div className="seller-shell" data-theme={theme}>
      <aside className="seller-sidebar">
        <NavLink className="seller-brand" to="/dashboard" aria-label="LinkDrop dashboard"><Brand inverse /></NavLink>
        <div className="seller-account">
          <span className="seller-avatar" aria-hidden="true">{initials}</span>
          <div><strong>{merchant.business_name}</strong><span>@{merchant.slug}</span></div>
        </div>
        <nav className="seller-navigation" aria-label="Seller workspace">
          <NavLink to="/dashboard"><LayoutDashboard size={19} aria-hidden="true" /> <span>Dashboard</span></NavLink>
          <NavLink to="/products"><PackageOpen size={20} aria-hidden="true" /> <span>Products</span></NavLink>
          <NavLink to="/settings"><Settings size={19} aria-hidden="true" /> <span>Settings</span></NavLink>
        </nav>
        <div className="seller-controls">
          <button className="seller-theme" type="button" role="switch" aria-label="Dark mode"
            aria-checked={theme === 'dark'} title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            onClick={toggleTheme}>
            <span className="seller-theme-label" aria-hidden="true">Appearance</span>
            <span className="seller-theme-track" aria-hidden="true">
              <span className="seller-theme-light"><Sun size={15} /></span>
              <span className="seller-theme-dark"><Moon size={15} /></span>
            </span>
          </button>
          <button className="button button-ghost seller-signout" type="button" onClick={() => void signOut()}
            aria-label={signingOut ? 'Signing out' : 'Sign out'} disabled={signingOut}>
            <LogOut size={19} aria-hidden="true" /><span>{signingOut ? 'Signing out…' : 'Sign out'}</span>
          </button>
        </div>
      </aside>
      <main className="seller-content">
        {signOutError && <Notice tone="error">Could not sign out. Please try again.</Notice>}
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/dashboard" element={<Dashboard merchant={merchant} />} />
            <Route path="/settings" element={<ShopSettings merchant={merchant} onSaved={updateMerchant} />} />
            <Route path="/products" element={<Products merchant={merchant} />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </Suspense>
      </main>
    </div>
  )
}
