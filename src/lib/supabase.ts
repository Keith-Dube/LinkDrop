import { createClient } from '@supabase/supabase-js'
import type { Database } from './types'

const projectUrl = import.meta.env.VITE_SUPABASE_URL?.trim()
const projectKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()

function isProjectUrl(value: string | undefined): value is string {
  if (!value) return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.host === '127.0.0.1:54321' || url.hostname === 'localhost'
  } catch {
    return false
  }
}

export const isConfigured = Boolean(isProjectUrl(projectUrl) && projectKey && !projectKey.startsWith('replace-'))

export const supabase = createClient<Database>(
  isConfigured && projectUrl ? projectUrl : 'https://unconfigured.invalid',
  isConfigured && projectKey ? projectKey : 'unconfigured',
  { auth: { autoRefreshToken: isConfigured, persistSession: isConfigured } },
)
