import '@/ui/styles/base.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Start } from '@/ui/start/Start'

const nothing = () => {}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Start onPhoto={nothing} onBlank={nothing} onExample={nothing} onProject={nothing} />
  </StrictMode>,
)
