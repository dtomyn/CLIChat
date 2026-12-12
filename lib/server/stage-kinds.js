// Lumen server: who does a lifecycle stage (plan 24, phase C). A workflow stage's `kind` is:
//   'agent'     (the default; workflows from before stage kinds have no `kind`): an agent writes the output in a chat.
//   'person'    a person provides the output: they choose a file in the project folder, or mark the stage as done with
//               a note (person-stages.js). There is no agent and no chat; autopilot never starts it.
// Free of the store, so autopilot's rules and the `lumen` tool server can use it.
const KINDS = Object.freeze(['agent', 'person']);

const kindOf = (def) => (def?.kind === 'person' ? 'person' : 'agent');
const isPersonStage = (def) => kindOf(def) === 'person';

module.exports = { KINDS, isPersonStage, kindOf };
