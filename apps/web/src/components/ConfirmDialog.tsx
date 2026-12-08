import * as Dialog from '@radix-ui/react-dialog'
import { Trash2 } from 'lucide-react'

type Props = {
  nodeName: string | null
  pending: boolean
  error?: string
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}

export function ConfirmDialog({ nodeName, pending, error, onOpenChange, onConfirm }: Props) {
  return (
    <Dialog.Root open={Boolean(nodeName)} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content dialog-content--compact" aria-describedby="remove-node-description">
          <div className="dialog-danger-icon"><Trash2 size={19} /></div>
          <Dialog.Title className="dialog-title">Remove this backend?</Dialog.Title>
          <Dialog.Description id="remove-node-description" className="dialog-description">
            {nodeName ? <><strong>{nodeName}</strong> will be removed from the node pool. You can add it again later.</> : 'The backend will be removed from the node pool.'}
          </Dialog.Description>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="dialog-actions">
            <Dialog.Close asChild><button type="button" className="button button--quiet">Keep backend</button></Dialog.Close>
            <button type="button" className="button button--danger" disabled={pending} onClick={onConfirm}>{pending ? 'Removing…' : 'Remove backend'}</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
