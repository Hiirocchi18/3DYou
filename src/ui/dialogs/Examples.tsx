import { assetUrl } from '@/core/load'
import { EXAMPLES } from '@/studio/documents'
import { Dialog } from '@/ui/kit'
import css from './dialogs.module.css'

export function Examples({ open, onClose, onChoose }: { open: boolean; onClose: () => void; onChoose: (id: string) => void }) {
  return (
    <Dialog title="Try an example" open={open} onClose={onClose}>
      <p className={css.lead}>Three made-up avatars to play with. Nothing about them is fixed.</p>
      <div className={css.examples}>
        {EXAMPLES.map((e) => (
          <button key={e.id} type="button" className={css.example} onClick={() => onChoose(e.id)}>
            <span className={css.examplePicture} style={{ background: e.colour }}>
              <img src={assetUrl(`assets/previews/example-${e.id}.webp`)} alt="" draggable={false} />
            </span>
            <span>
              <b>{e.label}</b>
              <span className={css.small}>{e.hint}</span>
            </span>
          </button>
        ))}
      </div>
    </Dialog>
  )
}
