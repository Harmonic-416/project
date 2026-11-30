/**
 * The model can't be asked: no key, an API error, a timeout, a refusal or
 * an answer that isn't JSON. `reason`: 'api' | 'timeout' | 'refusal' |
 * 'parse' | 'off'. The orchestrator turns it into a fallback to the plain
 * arrangement for that stage; it never fails the job.
 */
export class AgentUnavailable extends Error {
  constructor(message, reason = 'api') {
    super(message)
    this.name = 'AgentUnavailable'
    this.reason = reason
  }
}
