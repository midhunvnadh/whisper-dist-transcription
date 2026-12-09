import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { FilesTable } from './FilesTable'
import type { Recording } from '../types'

describe('FilesTable', () => {
  it('renders only the visible window for large recording lists', () => {
    const files: Recording[] = Array.from({ length: 1000 }, (_, index) => ({
      id: `file-${index}`,
      name: `Recording ${index}`,
      status: 'queued',
      progress: 0,
      stage: 'Waiting',
      node_id: null,
      node_name: null,
      error: null,
    }))

    const { container } = render(<FilesTable files={files} />)

    expect(screen.getByText('Recording 0')).toBeInTheDocument()
    expect(screen.queryByText('Recording 999')).not.toBeInTheDocument()
    expect(container.querySelectorAll('tbody tr[aria-rowindex]')).toHaveLength(18)

    const scrollContainer = container.querySelector('.files-scroll')!
    Object.defineProperty(scrollContainer, 'scrollTop', { configurable: true, value: 6000 })
    fireEvent.scroll(scrollContainer)

    expect(screen.getByText('Recording 100')).toBeInTheDocument()
    expect(screen.queryByText('Recording 0')).not.toBeInTheDocument()
  })
})
