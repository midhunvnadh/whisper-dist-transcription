import { Check, CircleAlert, Clock3, LoaderCircle, SkipForward } from 'lucide-react'
import type { Recording } from '../types'

const statusIcon = {
  queued: <Clock3 size={14} />,
  running: <LoaderCircle size={14} className="spin" />,
  completed: <Check size={14} />,
  skipped: <SkipForward size={14} />,
  failed: <CircleAlert size={14} />,
}

export function FilesTable({ files }: { files: Recording[] }) {
  if (!files.length) {
    return <div className="empty-state"><div className="empty-icon"><Clock3 /></div><h3>No batch started</h3><p>Start a batch to scan the recordings folder and track files here.</p></div>
  }

  return (
    <div className="files-scroll">
      <table className="files-table">
        <thead><tr><th>Recording</th><th>Status</th><th>Progress</th><th>Node</th></tr></thead>
        <tbody>
          {files.map((file) => (
            <tr key={file.id}>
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
        </tbody>
      </table>
    </div>
  )
}
