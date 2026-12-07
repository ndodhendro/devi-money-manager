import { createClient } from '@supabase/supabase-js'

const viteEnv = import.meta.env as Record<string, string | undefined> | undefined
const nodeProcess = (globalThis as { process?: { env?: Record<string, string | undefined> } })
  .process
const nodeEnv = nodeProcess?.env
function readEnv(value: string | undefined): string {
  return (value ?? '').trim()
}

// Blank counts as missing. GitHub Actions injects an empty string when a
// secret is unset, and `??` would keep that "" and crash createClient
// before React renders (black screen on GitHub Pages).
export const supabaseUrl = readEnv(
  viteEnv?.VITE_SUPABASE_URL ?? nodeEnv?.VITE_SUPABASE_URL,
)
const supabasePublishableKey = readEnv(
  viteEnv?.VITE_SUPABASE_PUBLISHABLE_KEY ?? nodeEnv?.VITE_SUPABASE_PUBLISHABLE_KEY,
)

export const isSupabaseConfigured = Boolean(supabaseUrl && supabasePublishableKey)

if (!isSupabaseConfigured) {
  // Surface a clear message in dev/prod console instead of a cryptic client error.
  console.warn(
    '[supabase] VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY belum diisi. ' +
      'Salin .env.example ke .env dan isi kredensial Supabase kamu.',
  )
}

export const supabase = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabasePublishableKey || 'placeholder-publishable-key',
  {
    auth: {
      // No login flow in this app (see design notes) - disable auth persistence noise.
      persistSession: false,
    },
  },
)
