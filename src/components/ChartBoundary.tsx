import { Component, type ReactNode } from 'react'
import { FeedError } from './FeedError'

// React caches rejected lazy imports. A reload resolves the current deployment's
// asset URLs while retaining the selected view, country and quarter in the URL.
export class ChartBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    return this.state.failed ? (
      <div className="grid h-full place-items-center">
        <FeedError retry={() => window.location.reload()} />
      </div>
    ) : (
      this.props.children
    )
  }
}
