import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/barlow/400.css'
import '@fontsource/barlow/500.css'
import '@fontsource/barlow/600.css'
import '@fontsource/barlow/700.css'
import '@fontsource/barlow-condensed/500.css'
import '@fontsource/barlow-condensed/600.css'
import '@fontsource/barlow-condensed/700.css'
import './styles.css'
import { App } from './App'
import { getBridge } from './bridge'

const bridge = getBridge()
const hash = window.location.hash.replace(/^#\/?/, '')
const view = bridge ? hash || 'deck' : 'web'
document.documentElement.dataset.view = view

const root = document.getElementById('root')
if (!root) throw new Error('Root element was not found.')
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>
)
