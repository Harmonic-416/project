import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import AppShell from '../shell/AppShell.jsx'
import { linkElsewhere } from '../shell/appRoute.js'
import VocalTab from '../tabs/vocal/VocalTab.jsx'
// Last, as before the split: the studio theme overrides the tabs' own styles.
import '../styles/studio.css'

// Harmonic Vocal (/vocal). Only the Vocal tab is imported here, so this page
// never downloads Guitar's player or models.
const elsewhere = linkElsewhere('vocal', window.location.search)
if (elsewhere) {
  window.location.replace(elsewhere + window.location.hash)
} else {
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <AppShell instrument="vocal" Main={VocalTab} />
    </StrictMode>,
  )
}
