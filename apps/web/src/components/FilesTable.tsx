import { useEffect, useRef, useState } from 'react'
import { Check, CircleAlert, Clock3, LoaderCircle, SkipForward } from 'lucide-react'
import type { Recording } from '../types'

const ROW_HEIGHT = 60
const VIEWPORT_HEIGHT = 560
const OVERSCAN = 8

const statusIcon = {
  queued: <Clock3 size={14} />,
  running: <LoaderCircle size={14} className="spin" />,
  completed: <Check size={14} />,
  skipped: <SkipForward size={14} />,
  failed: <CircleAlert size={14} />,
}

export function FilesTable({ files, loading = false, emptyTitle = 'No recordings found', emptyDescription = 'Try changing the search or status filter.' }: {
  files: Recording[]
  loading?: boolean
  emptyTitle?: string
  emptyDescription?: string
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0
    setScrollTop(0)
  }, [files.length])

  if (!files.length) {
    return <div className="empty-state"><div className="empty-icon"><Clock3 /></div><h3>{loading ? 'Loading recordings…' : emptyTitle}</h3><p>{loading ? 'Fetching this page of the work queue.' : emptyDescription}</p></div>
  }

  const firstRow = Math.min(files.length, Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN))
  const lastRow = Math.min(files.length, Math.ceil((scrollTop + VIEWPORT_HEIGHT) / ROW_HEIGHT) + OVERSCAN)
  const visibleFiles = files.slice(firstRow, lastRow)

  return (
    <div className="files-scroll" ref={scrollRef} onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}>
      <table className="files-table" aria-rowcount={files.length + 1}>
        <thead><tr><th>Recording</th><th>Status</th><th>Progress</th><th>Node</th></tr></thead>
        <tbody>
          {firstRow > 0 && <tr className="virtual-spacer" aria-hidden="true"><td colSpan={4} style={{ height: firstRow * ROW_HEIGHT }} /></tr>}
          {visibleFiles.map((file, index) => (
            <tr key={file.id} aria-rowindex={firstRow + index + 2} style={{ height: ROW_HEIGHT }}>
              <td><div className="file-name">{file.name}</div></td>
              <td><span className={`file-status file-status--${file.status}`}>{statusIcon[file.status]}{file.stage}</span>{file.error && <div className="file-error">{file.error}</div>}</td>
              <td>
                <div className="file-progress">
                  <div className="file-progress__track"><span className={file.status === 'completed' ? 'is-complete' : ''} style={{ width: `${file.progress}%` }} /></div>
                  <span>{file.status === 'completed' ? '100' : Math.round(file.progress)}%</span>
                </div>
              </td>
              <td className="file-node">{file.node_name ?? '—'}</td>
            </tr>
          ))}
          {lastRow < files.length && <tr className="virtual-spacer" aria-hidden="true"><td colSpan={4} style={{ height: (files.length - lastRow) * ROW_HEIGHT }} /></tr>}
        </tbody>
      </table>
    </div>
  )
}
