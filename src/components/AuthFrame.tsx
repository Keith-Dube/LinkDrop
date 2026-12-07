import { MapPin } from 'lucide-react'
import type { ReactNode } from 'react'
import { Brand } from './Brand'

export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <main className="auth-frame">
      <aside className="auth-scene" aria-label="LinkDrop">
        <img src="/seller-studio.jpg" alt="" className="auth-scene-photo" fetchPriority="high" />
        <div className="auth-scene-content">
          <Brand inverse />
          <div className="auth-scene-copy">
            <p>Share checkout links<br />in your DMs.</p>
            <span>Take payments in rand and track every order from one dashboard.</span>
          </div>
        </div>
      </aside>
      <section className="auth-work">
        <div className="auth-mobile-brand"><Brand /></div>
        {children}
        <div className="auth-footer"><MapPin size={15} aria-hidden="true" /> For South African social sellers</div>
      </section>
    </main>
  )
}
