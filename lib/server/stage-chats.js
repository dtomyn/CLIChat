// Lumen server: which lifecycle stage a chat belongs to. A stage's chat (startStage) and its traceability check's chat
// (the `check` stage action) are stamped when Lumen makes them: `conv.lifecycle = { runId, stageId, check? }`. A chat
// turn then reads that one run instead of looking through every run.
//
// Chats made before the stamp existed are stamped once, the first time Lumen needs to know (stampOlderChats): the only
// time every run is read for this (again on the next call if a run or chat couldn't be read or saved). Stamping keeps
// the chat's `updatedAt`, so it doesn't move in the sidebar. After that a chat without the stamp belongs to no stage.
const store = require('../store');

let stamped = false;

/**
 * Stamp the stage chats saved before chats were stamped, once per start of Lumen. `holding`: a chat the caller has
 * read and will save again; it gets the stamp too, so that save doesn't drop it.
 */
function stampOlderChats(holding = null) {
  if (stamped) return;
  let clean = true;
  let ids = [];
  try { ids = store.runs.ids(); } catch (e) { console.error('Listing runs to link older stage chats failed:', e); return; }
  for (const runId of ids) {
    // A run file that can't be read just now (Windows briefly locks it while it is saved): try again next time.
    const run = store.runs.get(runId);
    if (!run) { clean = false; continue; }
    for (const s of run.stages || []) {
      for (const [id, check] of [[s.conversationId, false], [s.gateConversationId, true]]) {
        if (!id) continue;
        try {
          const link = { runId: run.id, stageId: s.id, ...(check ? { check: true } : {}) };
          if (holding?.id === id && !holding.lifecycle) holding.lifecycle = link;
          const c = store.conversations.get(id);
          if (c && !c.lifecycle) { c.lifecycle = link; store.conversations.save(c, { touch: false }); }
        } catch (e) { clean = false; console.error('Linking an older stage chat to its stage failed:', e); }
      }
    }
  }
  stamped = clean;
}

/**
 * The run and stage a chat belongs to, as saved now, or null. `check`: it is the chat of the stage's traceability check.
 * A chat whose stage has since moved to another chat (or whose run is gone) belongs to no stage.
 * @param {object|null} conv the chat (its `id` and `lifecycle` are read)
 * @returns {{ run: object, stage: object, check: boolean } | null}
 */
function stageOfChat(conv) {
  if (!conv?.id) return null;
  stampOlderChats(conv);
  const link = conv.lifecycle;
  if (!link || typeof link !== 'object' || typeof link.runId !== 'string') return null;
  const run = store.runs.get(link.runId);
  const stage = run?.stages?.find((s) => s.id === link.stageId);
  if (!stage) return null;
  const check = link.check === true;
  if ((check ? stage.gateConversationId : stage.conversationId) !== conv.id) return null;
  return { run, stage, check };
}

module.exports = { stageOfChat, stampOlderChats };
