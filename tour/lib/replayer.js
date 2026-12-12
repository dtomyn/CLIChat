// Capture lookup for the tour: turns an app request into the answer captured
// for it (or a "not in this demo" note). Pure; runs in the browser and in Node.
//
// Steps: scripts/build-tour.js tags each capture with where the walk was when it was made, counting steps from 0:
//   i        while step i's action happens and until its result shows (a chat reply, a run created by Apply, the
//            polls meanwhile);
//   i + 0.5  after step i is done: the pages visited then, and the app's own polling, up to step i+1's action;
//   -0.5     the app starting, and the pages visited before step 0's action.
// answer(req, at) is asked with at = the step being done, minus 0.5 until its action has happened (tour/shim.js), so a
// read before the action shows the app as it was before it. A change (anything but GET) may use the captures of the
// step being done (Math.ceil(at)) even before the action is seen, because the change is the action.

export const NOTES = {
  NOT_IN_DEMO: 'Not available in this demo. Install Lumen to try it.',
  SUGGESTED_ONLY: 'The demo only answers the suggested questions.',
  SUGGESTED_VALUES: 'The demo only answers the suggested values.',
  ON_YOUR_COMPUTER: 'In Lumen this opens on your computer. In the demo, the file downloads instead.',
};

function stable(v) {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  }
  return JSON.stringify(v);
}

function bodyKey(body) {
  if (body === null || body === undefined || body === '') return '';
  let v = body;
  if (typeof body === 'string') {
    try { v = JSON.parse(body); } catch { return '<binary>'; }
  } else if (typeof body !== 'object') {
    return '<binary>';
  }
  return stable(v);
}

function queryKey(query) {
  const q = String(query || '').replace(/^\?/, '');
  if (!q) return '';
  const params = [...new URLSearchParams(q)].map(([k, v]) => k + '=' + v);
  return params.sort().join('&');
}

export function requestKey(method, path, query, body) {
  return [String(method).toUpperCase(), path, queryKey(query), bodyKey(body)].join(' ');
}

function parseBody(body) {
  if (body === null || body === undefined || body === '') return null;
  if (typeof body === 'string') {
    try { return JSON.parse(body); } catch { return null; }
  }
  return typeof body === 'object' ? body : null;
}

const VALUE_PATHS = [/^\/api\/recipes\//, /^\/api\/schedules/, /^\/api\/assistants/];

function note(name) {
  return { kind: 'note', note: name, status: 409, body: { error: NOTES[name], tourNote: name } };
}

// `step` says which capture answered, so the caller can tell that the current step's own change was answered.
function toAnswer(c) {
  return c.type === 'ndjson'
    ? { kind: 'ndjson', status: c.status, events: c.response, step: c.step }
    : { kind: 'json', status: c.status, body: c.response, step: c.step };
}

export function createReplayer(data) {
  const captures = (data && data.captures) || [];
  const keyed = captures.map((c) => ({ c, key: requestKey(c.method, c.path, c.query, c.body) }));
  let cursors = new Map(); // group id -> { step, n }

  // Answer from the latest-step group among `pool` at or before `upTo`, advancing a per-group cursor.
  function fromGroup(groupId, pool, upTo) {
    const eligible = pool.filter((c) => c.step <= upTo);
    if (!eligible.length) return null;
    const top = Math.max(...eligible.map((c) => c.step));
    const group = eligible.filter((c) => c.step === top);
    let cur = cursors.get(groupId);
    if (!cur || cur.step !== top) { cur = { step: top, n: 0 }; cursors.set(groupId, cur); }
    const pick = group[Math.min(cur.n, group.length - 1)];
    cur.n += 1;
    return toAnswer(pick);
  }

  return {
    // `at`: the step being done (0-based), minus 0.5 while its action hasn't happened yet (see the top of this file).
    answer(req, at) {
      const method = String(req.method || 'GET').toUpperCase();
      const u = new URL(req.url, 'http://x');
      const path = u.pathname;
      const body = parseBody(req.body);
      const key = requestKey(method, path, u.search, req.body);
      const step = Math.ceil(at); // the step being done
      const upTo = method === 'GET' ? at : step;

      const exact = fromGroup('k:' + key, keyed.filter((k) => k.key === key).map((k) => k.c), upTo);
      if (exact) return exact;

      if (method === 'GET') {
        const loose = captures.filter((c) => c.method === 'GET' && c.path === path);
        return fromGroup('g:' + path, loose, upTo) || note('NOT_IN_DEMO');
      }
      if (method === 'POST' && path === '/api/chat') {
        return note(body && body.recipeId ? 'SUGGESTED_VALUES' : 'SUGGESTED_ONLY');
      }
      if ((method === 'POST' || method === 'PUT') && VALUE_PATHS.some((re) => re.test(path))
          && captures.some((c) => c.path === path && c.step === step)) {
        return note('SUGGESTED_VALUES');
      }
      return note('NOT_IN_DEMO');
    },
    reset() { cursors = new Map(); },
  };
}
