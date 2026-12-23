import { changeSettings, useSettings } from '@/studio/settings'
import dialogs from '@/ui/dialogs/dialogs.module.css'
import { Dialog, Section, Segmented, Toggle } from '@/ui/kit'
import { SHORTCUTS } from '../shortcuts'

export function HelpDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { units, theme, autosave, shortcuts } = useSettings()
  return (
    <Dialog title="Settings and shortcuts" open={open} onClose={onClose}>
      <div className={dialogs.fields}>
        <Segmented label="Lengths" value={units} options={[{ value: 'metric', label: 'Centimetres' }, { value: 'imperial', label: 'Feet, inches' }]} onChange={(v) => changeSettings({ units: v })} />
        <Segmented label="Colours of the app" value={theme} options={[{ value: 'system', label: 'As the device' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} onChange={(v) => changeSettings({ theme: v })} />
        <Toggle label="Save by itself after every change" checked={autosave} onChange={(v) => changeSettings({ autosave: v })} />
        <Toggle label="Shortcuts with single keys" hint="Off, letters and numbers do nothing. Undo, redo and save stay." checked={shortcuts} onChange={(v) => changeSettings({ shortcuts: v })} />
      </div>
      <Section title="The stage">
        <p className={dialogs.lead}>Drag to turn the view, scroll or pinch to come closer, drag with two fingers or the right button to move it.</p>
      </Section>
      <Section title="Keyboard">
        <dl className={dialogs.keys}>
          {SHORTCUTS.map(({ keys, does }) => (
            <div key={does}>
              <dt>
                {keys.map((k) => (
                  <kbd key={k} className={dialogs.key}>
                    {k}
                  </kbd>
                ))}
              </dt>
              <dd>{does}</dd>
            </div>
          ))}
        </dl>
      </Section>
    </Dialog>
  )
}
