import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import AppShell from '../shell/AppShell.jsx'
import { linkElsewhere } from '../shell/appRoute.js'
import GuitarTab from '../tabs/guitar/GuitarTab.jsx'
// Last, as before the split: the studio theme overrides the tabs' own styles.
import '../styles/studio.css'

// Harmonic Guitar (/guitar). Only the Guitar tab is imported here, so this
// page never downloads Vocal's sheet-music renderer or the arranger.
const elsewhere = linkElsewhere('guitar', window.location.search)
if (elsewhere) {
  window.location.replace(elsewhere + window.location.hash)
} else {
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <AppShell instrument="guitar" Main={GuitarTab} />
    </StrictMode>,
  )
}
