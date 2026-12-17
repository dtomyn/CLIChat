// Lumen server: Process-wide handles set at startup (the schedule runner; how many built-ins this start updated).

const state = { scheduleRunner: null, builtinsUpdated: null };

module.exports = state;
