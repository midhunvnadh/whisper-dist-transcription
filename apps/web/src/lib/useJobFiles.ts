import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import type { RecordingStatus } from '../types'

export const JOB_FILES_PAGE_SIZE = 100

export function useJobFiles(jobId: string | undefined, status: RecordingStatus | undefined, search: string, page: number) {
  return useQuery({
    queryKey: ['job-files', jobId, status, search, page],
    queryFn: () => api.jobFiles(jobId!, {
      offset: page * JOB_FILES_PAGE_SIZE,
      limit: JOB_FILES_PAGE_SIZE,
      status,
      search,
    }),
    enabled: Boolean(jobId),
    gcTime: 30_000,
    refetchInterval: jobId ? 2000 : false,
  })
}
