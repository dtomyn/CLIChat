// Turns a captured list of NDJSON events into a paced stream, so a reply
// appears to type itself out like the real app.

export function paceSchedule(events, { startMs = 600, textMs = 33, toolMs = 650 } = {}) {
  let started = false;
  return events.map((event, i) => {
    const isWork = event.type === 'text' || event.type === 'tool';
    let delayMs = 0;
    if (i === 0) delayMs = 0;
    else if (isWork && !started) delayMs = startMs;
    else if (events[i - 1].type === 'tool') delayMs = toolMs;
    else if (isWork) delayMs = textMs;
    if (isWork) started = true;
    return { delayMs, event };
  });
}

export function paceStream(events, opts) {
  const schedule = paceSchedule(events, opts);
  const enc = new TextEncoder();
  let i = 0;
  let timer = null;
  let cancelled = false;
  return new ReadableStream({
    pull(controller) {
      if (cancelled) return undefined;
      if (i >= schedule.length) {
        controller.close();
        return undefined;
      }
      const { delayMs, event } = schedule[i++];
      return new Promise(resolve => {
        timer = setTimeout(() => {
          timer = null;
          if (!cancelled) controller.enqueue(enc.encode(JSON.stringify(event) + '\n'));
          resolve();
        }, delayMs);
      });
    },
    cancel() {
      cancelled = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  });
}
