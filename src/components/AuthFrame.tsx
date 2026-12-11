import type { ReactNode } from 'react'
import { Brand } from './Brand'

export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <main className="auth-frame">
      <aside className="auth-scene" aria-label="About LinkDrop">
        <Brand inverse />
        <div className="auth-scene-copy">
          <p>Checkout links for chat commerce.</p>
          <span>Share orders over WhatsApp or Instagram and accept payments in rand.</span>
        </div>
      </aside>
      <section className="auth-work">
        <div className="auth-mobile-brand"><Brand /></div>
        {children}
      </section>
    </main>
  )
}
