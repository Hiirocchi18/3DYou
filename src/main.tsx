import '@/ui/styles/base.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { startWorker } from '@/project/worker'
import { App } from '@/ui/App'
import { Boundary } from '@/ui/Boundary'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Boundary>
      <App />
    </Boundary>
  </StrictMode>,
)

// offline use, and several processor threads on hosts that cannot send the headers for them
void startWorker()
