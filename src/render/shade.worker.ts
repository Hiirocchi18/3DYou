import { serve } from '@/core/rpc'
import { shadeHandlers } from './shadeHandlers'

serve(shadeHandlers)
