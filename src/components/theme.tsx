import { Moon, Sun } from 'lucide-react'
import { createContext, useContext, useState, type ReactNode } from 'react'

type Theme = 'light' | 'dark'
const ThemeContext = createContext<{ theme: Theme; toggleTheme: () => void } | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
  )

  function toggleTheme() {
    const nextTheme = theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = nextTheme
    setTheme(nextTheme)
    try {
      localStorage.setItem('linkdrop-seller-theme', nextTheme)
    } catch {
      // The page can still switch themes when browser storage is unavailable.
    }
  }

  return <ThemeContext.Provider value={{ theme, toggleTheme }}>{children}</ThemeContext.Provider>
}

export function ThemeToggle({ showLabel = false }: { showLabel?: boolean }) {
  const appearance = useContext(ThemeContext)
  if (!appearance) throw new Error('ThemeToggle requires ThemeProvider')

  const isDark = appearance.theme === 'dark'
  return (
    <button className="theme-toggle" type="button" role="switch" aria-label="Dark mode" aria-checked={isDark}
      title={isDark ? 'Switch to light mode' : 'Switch to dark mode'} onClick={appearance.toggleTheme}>
      {showLabel && <span className="theme-toggle-label" aria-hidden="true">Appearance</span>}
      <span className="theme-toggle-track" aria-hidden="true">
        <span className="theme-toggle-light"><Sun size={15} /></span>
        <span className="theme-toggle-dark"><Moon size={15} /></span>
      </span>
    </button>
  )
}
