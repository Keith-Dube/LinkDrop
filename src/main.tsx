import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import './styles.css'
import { Loading } from './components/Notice'

const SellerApp = lazy(async () => ({ default: (await import('./SellerApp')).SellerApp }))
const PublicCheckout = lazy(async () => ({ default: (await import('./checkout/Checkout')).PublicCheckout }))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/pay/:orderCode" element={<PublicCheckout />} />
          <Route path="*" element={<SellerApp />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  </StrictMode>,
)
