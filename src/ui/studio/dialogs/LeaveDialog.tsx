import { LogOut, Save } from 'lucide-react'
import { useState } from 'react'
import { useSaving, type Saver } from '@/studio/autosave'
import dialogs from '@/ui/dialogs/dialogs.module.css'
import { Button, Dialog, Notice } from '@/ui/kit'

/** Starting over closes the studio, so work that is only in memory is mentioned first. */
export function LeaveDialog({ open, onClose, saver, onLeave }: { open: boolean; onClose: () => void; saver: Saver | null; onLeave: () => void }) {
  const save = useSaving((s) => s.save)
  const [busy, setBusy] = useState(false)
  const kept = save.state === 'saved'
  const keep = async () => {
    setBusy(true)
    const done = await saver?.save(true)
    setBusy(false)
    if (done) onLeave()
  }
  return (
    <Dialog
      title="Start over"
      open={open}
      onClose={onClose}
      actions={
        kept ? (
          <Button kind="primary" icon={LogOut} onClick={onLeave}>
            Go to the start
          </Button>
        ) : (
          <>
            <Button icon={LogOut} disabled={busy} onClick={onLeave}>
              Leave without saving
            </Button>
            <Button kind="primary" icon={Save} disabled={busy} onClick={() => void keep()}>
              Save and leave
            </Button>
          </>
        )
      }
    >
      <p>{kept ? 'This avatar is saved in this browser. You find it again under “Open a project”.' : 'The latest changes of this avatar are not saved. Leaving without saving loses them.'}</p>
      {save.state === 'failed' && <Notice tone="warn">{save.message}</Notice>}
      <p className={dialogs.small}>Starting over does not delete anything you saved.</p>
    </Dialog>
  )
}
