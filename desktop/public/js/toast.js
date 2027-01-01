// toast
export function toast(text, err = false) {
  const t = document.createElement('div')
  t.className = 'toast' + (err ? ' err' : ''); t.textContent = text
  document.body.append(t); setTimeout(() => t.remove(), err ? 5000 : 2600)
}
