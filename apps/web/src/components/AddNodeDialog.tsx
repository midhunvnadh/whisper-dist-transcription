import { useState, type FormEvent } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { ArrowUpRight, X } from 'lucide-react'

type Props = {
  open: boolean
  pending: boolean
  error?: string
  onOpenChange: (open: boolean) => void
  onSubmit: (name: string, url: string) => void
}

export function AddNodeDialog({ open, pending, error, onOpenChange, onSubmit }: Props) {
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    onSubmit(name, url)
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content" aria-describedby="add-node-description">
          <div className="dialog-heading">
            <div>
              <Dialog.Title className="dialog-title">Connect a backend</Dialog.Title>
              <Dialog.Description id="add-node-description" className="dialog-description">
                Add a Whisper server to the pool. We’ll check its health as soon as it’s saved.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" className="icon-button" aria-label="Close dialog"><X size={17} /></button>
            </Dialog.Close>
          </div>
          <form className="dialog-form" onSubmit={submit}>
            <label>Display name<input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="Studio Mac mini" required maxLength={100} /></label>
            <label>Base URL<input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="http://192.168.1.20:8000" type="url" required /></label>
            {error && <p className="form-error" role="alert">{error}</p>}
            <div className="dialog-actions">
              <Dialog.Close asChild><button type="button" className="button button--quiet">Cancel</button></Dialog.Close>
              <button className="button button--primary" disabled={pending}>{pending ? 'Checking…' : 'Add and check'}<ArrowUpRight size={15} /></button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
