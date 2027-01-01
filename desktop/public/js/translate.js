// translate tab
import { setupTranslate } from '/translate.js'
import { vars, $, $$, autosize, closeDrawer, confirmIt, esc, getJ, icon, input, newId, openDrawer, postJ, saveDecks, toast } from './index.js'

export const openTranslate = setupTranslate({
  $, $$, esc, getJ, postJ, icon, toast, confirmIt,
  addDeck(title, cards) {
    if (!cards.length) return toast('no terms to make cards from')
    vars.decks.unshift({ id: newId(), title, topic: '', created: Date.now(), chat: null, cards: cards.map(c => ({ q: c.q, a: c.a, due: 0, ivl: 0, ease: 2.5, reps: 0 })) })
    saveDecks(); openDrawer('cards'); toast(`${cards.length} cards added`)
  },
  useInChat(text) {
    input.value = text; autosize()
    if (matchMedia('(max-width: 860px)').matches) closeDrawer()
    input.focus()
  },
})
