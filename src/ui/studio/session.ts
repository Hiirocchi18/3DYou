import { createContext, useContext } from 'react'
import type { StudioSession } from '@/studio/session'

export const SessionContext = createContext<StudioSession | null>(null)
/** The running engine, or null while it starts. */
export const useSession = () => useContext(SessionContext)
