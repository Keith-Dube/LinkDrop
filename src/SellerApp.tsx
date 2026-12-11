import { LayoutDashboard, LogOut, PackageOpen, Settings } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom'
import { Login } from './auth/Login'
import { Onboarding } from './auth/Onboarding'
import { ShopSettings } from './seller/ShopSettings'
import { Brand } from './components/Brand'
import { Loading, Notice } from './components/Notice'
import { ThemeToggle } from './components/theme'
import { isConfigured, supabase } from './lib/supabase'
import type { Merchant } from './lib/types'

const Dashboard = lazy(async () => ({ default: (await import('./seller/Dashboard')).Dashboard }))
const Products = lazy(async () => ({ default: (await import('./seller/Products')).Products }))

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
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState(false)
  const initials = merchant.business_name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase()).join('')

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
    <div className="seller-shell">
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
          <ThemeToggle showLabel />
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
