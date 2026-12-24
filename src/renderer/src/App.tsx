import { getBridge } from './bridge'
import { FlightDeck } from './FlightDeck'
import { Hud } from './Hud'
import { Composer } from './Composer'
import { Overlay } from './Overlay'
import { DemoApp } from './DemoApp'

export function App(): React.JSX.Element {
  const bridge = getBridge()
  if (!bridge) return <DemoApp />
  const view = window.location.hash.replace(/^#\/?/, '') || 'deck'
  if (view === 'hud') return <Hud bridge={bridge} />
  if (view === 'composer') return <Composer bridge={bridge} />
  if (view === 'overlay') return <Overlay bridge={bridge} />
  return <FlightDeck bridge={bridge} />
}
