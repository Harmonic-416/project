import HelpControl from './onboarding/HelpControl.jsx'
import TipAnchor from './onboarding/Tip.jsx'
import { BackIcon } from '../tabs/home/homeIcons.jsx'
import '../tabs/home/HomeTab.css'
import '../tabs/home/HomePage.css'

/**
 * A page with a way back: a back button (`backLabel`, e.g. "Vocal"), a title
 * that carries the page's tip, and the content. Used by each app's Account
 * page (shell/AccountPage.jsx) for itself and its full lists.
 */
export default function SubPage({ title, tip, backLabel, onBack, children }) {
  return (
    <div className="hp-subpage">
      <button type="button" className="hp-back" onClick={onBack}>
        <BackIcon /> {backLabel}
      </button>
      <TipAnchor id={tip}><h2 className="hp-subpage__title">{title}</h2></TipAnchor>
      <HelpControl />
      {children}
    </div>
  )
}
