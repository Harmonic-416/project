import { AgentUnavailable } from './errors.js'

/**
 * Stand-ins for the arranger agent's model hooks ({ melody, harmony }:
 * async ({ system, user }, schema) → the answer's JSON), for tests and
 * offline replays. No SDK and no network here.
 */

/** A scripted answer that never comes (for timeouts). */
export const NEVER = Symbol('never')

/**
 * Hooks that answer from `script` ({ melody: [...], harmony: [...] }) in
 * order: a JSON value (returned as a copy), an Error (thrown), a function
 * ((prompt, schema, attempt) → answer) or NEVER. Past the end of a list it
 * throws AgentUnavailable. `calls` records every prompt received.
 */
export function scriptedModel(script = {}) {
  const calls = { melody: [], harmony: [] }
  const hook = (step) => async (prompt, schema) => {
    const attempt = calls[step].length
    calls[step].push({ ...prompt, schema })
    const list = script[step] ?? []
    if (attempt >= list.length) throw new AgentUnavailable(`No scripted ${step} answer ${attempt + 1}`, 'api')
    const next = list[attempt]
    if (next === NEVER) return new Promise(() => {})
    if (next instanceof Error) throw next
    if (typeof next === 'function') return next(prompt, schema, attempt)
    return structuredClone(next)
  }
  return { melody: hook('melody'), harmony: hook('harmony'), calls }
}

/** `hooks` with each prompt and answer saved through `save(name, data)` as `<step>.<n>.json`, for replayModel. */
export function recordingModel(hooks, save) {
  const counts = { melody: 0, harmony: 0 }
  const wrap = (step) => async (prompt, schema) => {
    const n = ++counts[step]
    const answer = await hooks[step](prompt, schema)
    save(`${step}.${n}.json`, { prompt, answer })
    return answer
  }
  return { ...hooks, melody: wrap('melody'), harmony: wrap('harmony') }
}

/**
 * Hooks that answer from what recordingModel saved (`load(name)` → data,
 * or null when missing), in order. `onPromptChange(name)` is told when the
 * prompt now differs from the one the answer was recorded for (the draft,
 * the prompt text or the gate's feedback changed since): the old answer is
 * still replayed, but it no longer shows what the model would say.
 */
export function replayModel(load, { onPromptChange = null } = {}) {
  const counts = { melody: 0, harmony: 0 }
  const hook = (step) => async (prompt) => {
    const n = ++counts[step]
    const name = `${step}.${n}.json`
    const saved = load(name)
    if (!saved) throw new AgentUnavailable(`No recorded ${step} answer ${n}`, 'api')
    if (onPromptChange && prompt && saved.prompt && (saved.prompt.user !== prompt.user || saved.prompt.system !== prompt.system)) onPromptChange(name)
    return saved.answer
  }
  return { melody: hook('melody'), harmony: hook('harmony') }
}
