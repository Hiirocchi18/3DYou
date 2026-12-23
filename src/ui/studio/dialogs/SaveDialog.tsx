import { FileDown, FolderOpen, Save } from 'lucide-react'
import { useState } from 'react'
import { useAvatar } from '@/avatar/store'
import { useSaving, type Saver } from '@/studio/autosave'
import { services } from '@/studio/services'
import { changeSettings, useSettings } from '@/studio/settings'
import { useStudio } from '@/studio/state'
import dialogs from '@/ui/dialogs/dialogs.module.css'
import { savedText } from '@/ui/format'
import { Button, Dialog, Notice, Spinner, TextField, Toggle } from '@/ui/kit'

/** Mounted while it is open, so that every visit starts fresh. */
export function SaveDialog(props: Parameters<typeof SaveProject>[0]) {
  return props.open ? <SaveProject {...props} /> : null
}

function SaveProject({ open, onClose, saver, onProjects }: { open: boolean; onClose: () => void; saver: Saver | null; onProjects: () => void }) {
  const save = useSaving((s) => s.save)
  const autosave = useSettings((s) => s.autosave)
  const hasPhoto = useAvatar((s) => s.scan !== null)
  const [packing, setPacking] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const name = useAvatar((s) => s.spec.name)
  const [draft, setDraft] = useState<string | null>(null)

  /**
   * The file and the list of projects carry the name, and phones have no room for it in the bar at the top.
   * It counts when a button is pressed or the dialog closes: on leaving the field the lines above would change and
   * push the button away from under the finger.
   */
  const rename = () => {
    const next = draft?.trim().slice(0, 60)
    setDraft(null)
    if (next && next !== name) useAvatar.getState().edit('name', () => ({ name: next }))
  }
  const close = () => {
    rename()
    onClose()
  }
  const keep = async () => {
    rename()
    if (!(await saver?.save(true))) return
    useStudio.getState().say('Project saved in this browser.', 'ok')
    onClose()
  }
  const pack = async () => {
    if (!saver) return
    rename()
    setProblem(null)
    setPacking(true)
    try {
      const { packProject } = await services.project()
      const blob = await packProject(await saver.project(true))
      const { download } = await services.exporter()
      download(blob, useAvatar.getState().spec.name, '3dyou')
      useStudio.getState().say('Project file saved to your downloads.', 'ok')
      onClose()
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'The project file could not be made.')
    } finally {
      setPacking(false)
    }
  }

  return (
    <Dialog
      title="Save project"
      open={open}
      onClose={close}
      actions={
        <>
          <Button icon={FileDown} disabled={!saver || packing} onClick={() => void pack()}>
            Save as a file
          </Button>
          <Button kind="primary" icon={Save} disabled={!saver || save.state === 'saving'} onClick={() => void keep()}>
            Save in this browser
          </Button>
        </>
      }
    >
      <p className={dialogs.lead}>
        {save.state === 'saved' ? `Saved in this browser ${savedText(save.at)}.` : save.state === 'dirty' ? 'There are changes that are not saved yet.' : save.state === 'saving' ? 'Saving now.' : 'Not saved yet.'}
        {' A file is safe even when the browser is cleared, and opens on any other device.'}
      </p>
      <TextField label="Name" value={draft ?? name} onChange={setDraft} />
      {save.state === 'failed' && <Notice tone="warn">{save.message}</Notice>}
      {problem && <Notice tone="warn">{problem}</Notice>}
      {packing && <Spinner label="Packing the file" />}
      <Toggle label="Save by itself after every change" hint="Only in this browser, on this device." checked={autosave} onChange={(on) => changeSettings({ autosave: on })} />
      {hasPhoto && <p className={dialogs.small}>A project contains your photo. Share the file only with people who may see it.</p>}
      <div>
        <Button kind="quiet" icon={FolderOpen} onClick={() => {
          rename()
          onProjects()
        }}>
          Open or delete saved projects
        </Button>
      </div>
    </Dialog>
  )
}
