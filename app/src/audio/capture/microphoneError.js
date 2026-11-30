export function microphoneError(error) {
  switch (error?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Microphone access was denied. Allow microphone access in your browser settings, then try again.'
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No suitable microphone was found. Connect or select a microphone, then try again.'
    case 'NotReadableError':
    case 'AbortError':
      return 'The microphone could not start. Check the connection and close other apps using it, then try again.'
    default:
      return error?.message || 'Microphone unavailable. Check your input and try again.'
  }
}
