// Lumen server: Process-wide handles set at startup (the schedule runner, the program-map watcher; how many built-ins this start updated).

const state = { scheduleRunner: null, mapWatch: null, builtinsUpdated: null };

module.exports = state;
