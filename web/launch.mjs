// An app shortcut is a navigation intent, not a transaction or a return URL.
export const DEFAULT_TAB = 'flow'
const allowed = new Set(['expense','income','sms','image','entry','assets'])
export function shortcutAction(value) {
  return typeof value === 'string' && allowed.has(value) ? value : ''
}
export function shortcutFromQuery(query) {
  const values = query.getAll('action')
  return values.length === 1 ? shortcutAction(values[0]) : ''
}
// The caller supplies existing authenticated UI actions. Even a valid shortcut
// opens a blank form only; nothing is posted and no clipboard is read.
export function dispatchShortcut(value, {entry, sms, image, assets}) {
  switch(shortcutAction(value)){
    case 'income': case 'expense': entry({type:value}); break
    case 'entry': entry(); break
    case 'sms': sms(); break
    case 'image': image(); break
    case 'assets': assets(); break
    default: return false
  }
  return true
}
