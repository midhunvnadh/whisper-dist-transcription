import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './api'
import type { DashboardState } from '../types'

export function useDashboard() {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: ['dashboard'],
    queryFn: api.state,
    refetchInterval: 5000,
  })
  const [connected, setConnected] = useState(false)

  useEffect(() => {
    const events = new EventSource('/api/events')
    events.onopen = () => setConnected(true)
    events.onerror = () => setConnected(false)
    events.addEventListener('state', (event) => {
      try {
        queryClient.setQueryData<DashboardState>(['dashboard'], JSON.parse(event.data))
        setConnected(true)
      } catch {
        setConnected(false)
      }
    })
    return () => events.close()
  }, [queryClient])

  return { ...query, connected }
}
