import packageJson from '../../package.json'

/** In-app mark. Same artwork as the PWA icons in `public/`. */
export const APP_LOGO_URL = `${import.meta.env.BASE_URL}pwa-512.png`

export const APP_VERSION = packageJson.version
