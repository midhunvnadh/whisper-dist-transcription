import * as Tabs from '@radix-ui/react-tabs'
import type { Job } from '../types'

const statuses = [
  { value: 'all', label: 'All files' },
  { value: 'running', label: 'In progress', count: 'running' },
  { value: 'queued', label: 'Queued', count: 'queued' },
  { value: 'completed', label: 'Completed', count: 'completed' },
  { value: 'skipped', label: 'Skipped', count: 'skipped' },
  { value: 'failed', label: 'Failed', count: 'failed' },
] as const

type Status = typeof statuses[number]['value']

type Props = {
  value: Status
  counts: Job['counts'] | null
  total: number
  onChange: (value: Status) => void
}

export function FileStatusTabs({ value, counts, total, onChange }: Props) {
  return (
    <Tabs.Root className="status-tabs" value={value} onValueChange={(next: string) => onChange(next as Status)}>
      <Tabs.List className="status-tabs__list" aria-label="Filter recordings by status">
        {statuses.map((status) => {
          const count = status.value === 'all' ? total : counts?.[status.count] ?? 0
          return (
            <Tabs.Trigger className="status-tabs__trigger" key={status.value} value={status.value}>
              {status.label}<span>{count}</span>
            </Tabs.Trigger>
          )
        })}
      </Tabs.List>
    </Tabs.Root>
  )
}
