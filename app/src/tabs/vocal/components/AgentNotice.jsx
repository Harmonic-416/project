import './AgentNotice.css'
import { agentSummary } from '../arrange/agent/report.js'

/**
 * What Harmonic's arranger agent did for an arrangement (the job's
 * `summary.agent`, arrange/agent/report.js): one sentence, and the spots
 * it wasn't sure of as "Spots to listen to". Nothing when the agent didn't
 * run (arranging from a file, or the worker without ARRANGER_AGENT).
 */
function AgentNotice({ agent }) {
  const summary = agentSummary(agent)
  if (!summary) return null
  return (
    <div className="vocal-tab__arranged agent-notice">
      <p className="agent-notice__sentence">{summary.sentence}</p>
      {summary.spots.length > 0 && (
        <details className="agent-notice__spots">
          <summary>Spots to listen to ({summary.spots.length})</summary>
          <ul>
            {summary.spots.map((spot) => (
              <li key={spot}>{spot}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

export default AgentNotice
