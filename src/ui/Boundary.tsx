import { Component, type ReactNode } from 'react'
import { Button, SwingTag } from './kit'
import css from './App.module.css'

/** The last net: whatever breaks in the interface, people get words and a way on instead of an empty page. */
export class Boundary extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false }

  static getDerivedStateFromError() {
    return { broken: true }
  }

  override render() {
    if (!this.state.broken) return this.props.children
    return (
      <main className={css.broken}>
        <SwingTag className={css.tag}>
          <div className={css.message} role="alert">
            <h1>The app stopped</h1>
            <p>Something went wrong in the interface. Projects saved in this browser are safe. Load the page again and open your project.</p>
            <Button kind="primary" wide onClick={() => location.reload()}>
              Load the page again
            </Button>
          </div>
        </SwingTag>
      </main>
    )
  }
}
