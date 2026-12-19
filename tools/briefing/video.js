'use strict';
// Making an MP4 of a briefing deck with PowerPoint itself (plan 30, D2). For now: is PowerPoint here?
const { execFileSync } = require('node:child_process');

let found = null;

/** Is PowerPoint installed (registered for automation)? Checked once. LUMEN_NO_POWERPOINT=1 says no (tests). */
function hasPowerPoint() {
  if (process.env.LUMEN_NO_POWERPOINT === '1') return false;
  if (process.platform !== 'win32') return false;
  if (found === null) {
    try { execFileSync('reg', ['query', 'HKCR\\PowerPoint.Application'], { stdio: 'ignore', windowsHide: true, timeout: 10000 }); found = true; } catch { found = false; }
  }
  return found;
}

module.exports = { hasPowerPoint };
