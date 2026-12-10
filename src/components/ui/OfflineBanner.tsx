import { useQueryClient } from '@tanstack/react-query'
import { WifiOff, RefreshCw } from 'lucide-react'
import { useConnectivity } from '../../api/hooks'
import Button from './button'

export default function OfflineBanner() {
  const connectivity = useConnectivity()
  const queryClient = useQueryClient()

  if (connectivity === 'online') return null

  return (
    <div
      role="status"
      className="fixed inset-x-0 bottom-0 z-50 border-t border-amber-300 bg-amber-50 px-4 py-3 shadow-lg"
    >
      <div className="mx-auto flex max-w-2xl items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm text-amber-800">
          <WifiOff className="h-4 w-4 shrink-0" />
          You are offline. Changes are disabled until the server is reachable.
        </p>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => queryClient.invalidateQueries()}
          className="shrink-0"
        >
          <RefreshCw className="mr-1.5 h-4 w-4" />
          Retry
        </Button>
      </div>
    </div>
  )
}
