export default function VocalPassagePicker({ bars, selection, onChange, disabled }) {
  if (!bars.length) return null
  const first = selection?.first ?? bars[0].number
  const last = selection?.last ?? bars.at(-1).number
  return (
    <fieldset className="v-passage" disabled={disabled}>
      <legend>Practice passage</legend>
      <label>First bar <select value={first} onChange={(event) => {
        const next = Number(event.target.value)
        onChange({ first: next, last: Math.max(next, last), loop: selection?.loop ?? false })
      }}>
        {bars.map(({ number }) => <option key={number}>{number}</option>)}
      </select></label>
      <label>Last bar <select value={last} onChange={(event) => {
        const next = Number(event.target.value)
        onChange({ first: Math.min(first, next), last: next, loop: selection?.loop ?? false })
      }}>
        {bars.map(({ number }) => <option key={number}>{number}</option>)}
      </select></label>
      {selection && <>
        <label><input type="checkbox" checked={selection.loop}
          onChange={(event) => onChange({ ...selection, loop: event.target.checked })} /> Repeat in Listen</label>
        <button type="button" onClick={() => onChange(null)}>Clear passage</button>
      </>}
    </fieldset>
  )
}
