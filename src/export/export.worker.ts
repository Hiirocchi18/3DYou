import { serve } from '@/core/rpc'
import { handlers } from './handlers'

serve(handlers)
