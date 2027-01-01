import { createRoot } from 'react-dom/client'
import App from './App'
// The device draws cards in Roboto; a bundled copy keeps the preview's metrics identical and
// its screenshots deterministic (no webfont fetch, no fallback face).
import '@fontsource/roboto/300.css'
import '@fontsource/roboto/400.css'
import '@fontsource/roboto/500.css'
import '@fontsource/roboto/700.css'
import './styles.css'
// vendor styles: pure-CSS device frames + the DivKit runtime stylesheet
import 'devices.css/dist/devices.min.css'
import '@divkitframework/divkit/dist/client.css'

// SPA entry — mounted once, no SSR. Hash routing keeps every view reachable
// from a static file server or a Tauri shell.
const container = document.getElementById('root')
if (!container) throw new Error('#root not found')
createRoot(container).render(<App />)
