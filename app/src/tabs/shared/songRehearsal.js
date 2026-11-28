export async function rehearsalRequest(supabase, name, params) {
  const { data, error } = await supabase.rpc(name, params)
  if (error) throw error
  return data
}

export function readRehearsalLink() {
  const query = new URLSearchParams(window.location.search)
  const id = query.get('rehearsal')
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id ?? '')
    ? { id, tab: query.get('instrument') === 'guitar' ? 'guitar' : 'vocal' }
    : null
}
