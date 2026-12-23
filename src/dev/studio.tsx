/**
 * The whole app with a made-up scan, so that the way from the photo to the studio can be tried without the networks.
 * Any picture may be chosen. Parameters: scan=ok|people|download|nobody|unreadable|too-small|memory|broken|real
 * pace=1 (seconds per step)  webgl=1  notes=feet-hidden,hat
 */
import '@/ui/styles/base.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { services } from '@/studio/services'
import { App } from '@/ui/App'
import { Boundary } from '@/ui/Boundary'
import { fakeScan } from './studio-scan'

const q = new URLSearchParams(location.search)
if (q.get('scan') !== 'real') services.scan = async () => ({ ...(await import('@/scan')), scanPhoto: fakeScan(q) })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Boundary>
      <App />
    </Boundary>
  </StrictMode>,
)
