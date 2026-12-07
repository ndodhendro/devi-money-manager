import packageJson from '../../package.json'
import { supabaseUrl } from './supabase'

const LOGO_PATH =
  '/storage/v1/object/public/ndod-budget/logo/ndod-budget-logo-transparent.png'

/** Public logo on the same Supabase project as `VITE_SUPABASE_URL`. */
export const APP_LOGO_URL = supabaseUrl
  ? `${supabaseUrl.replace(/\/+$/, '')}${LOGO_PATH}`
  : ''

export const APP_VERSION = packageJson.version
