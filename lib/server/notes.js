// Lumen server: notes for the AI about what happened outside the chat since its last turn, such as an Approve card a
// person applied or discarded. runTurn adds them to the next turn and then clears them (lib/server/chat.js).
// They are stored on the chat as `adoNotes`, the name from their first use (Azure DevOps change sets), so chats saved
// before still load.
const store = require('../store');

/** Add (or replace) the note with this id on a chat and save the chat. */
function addNote(conv, id, text) {
  conv.adoNotes = [...(conv.adoNotes || []).filter((n) => n.id !== id), { id, text }];
  return store.conversations.save(conv);
}

module.exports = { addNote };
