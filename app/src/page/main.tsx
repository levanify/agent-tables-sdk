import '@agent-whiteboard/react/editor.css'
import './page.css'
import { createRoot } from 'react-dom/client'
import { App } from './app.tsx'
import { Mishap } from './mishap.tsx'

const place = document.getElementById('page')
if (place === null) throw new Error('The page has no place for the app')
createRoot(place).render(
  <Mishap>
    <App />
  </Mishap>,
)
