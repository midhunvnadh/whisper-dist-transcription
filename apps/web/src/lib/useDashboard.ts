import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './api'
import type { DashboardState } from '../types'

export function useDashboard() {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: ['dashboard'],
    queryFn: api.state,
    refetchInterval: 30_000,
  })
  const [connected, setConnected] = useState(false)

  useEffect(() => {
    const events = new EventSource('/api/events')
    let previousState: string | undefined
    events.onopen = () => setConnected(true)
    events.onerror = () => setConnected(false)
    events.addEventListener('state', (event) => {
      try {
        const payload = (event as MessageEvent<string>).data
        if (payload === previousState) return
        previousState = payload
        queryClient.setQueryData<DashboardState>(['dashboard'], JSON.parse(payload))
        setConnected(true)
      } catch {
        setConnected(false)
      }
    })
    return () => events.close()
  }, [queryClient])

  return { ...query, connected }
}
