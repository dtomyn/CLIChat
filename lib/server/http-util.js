// Lumen server: JSON responses and request bodies.

const send = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
// An error the client caused: server.js answers it with `httpStatus` and the message, and doesn't log it as a fault.
// (Not `status`: errors from Azure DevOps carry its HTTP status there, which isn't the answer to give the browser.)
const httpError = (httpStatus, message) => Object.assign(new Error(message), { httpStatus });
// Past the limit the rest of the body is read and dropped (not cut off), so the browser still gets the 413 answer.
// The biggest request body Lumen reads (an upload). GET /api/status passes it to the page as limits.uploadBytes.
const UPLOAD_LIMIT = 25 * 1024 * 1024;
const readBody = (req, limit = UPLOAD_LIMIT) => new Promise((resolve, reject) => {
  const chunks = []; let size = 0, over = false;
  req.on('data', (c) => {
    if (over) return;
    size += c.length;
    if (size > limit) { over = true; chunks.length = 0; reject(httpError(413, `That is too large. The limit is ${Math.round(limit / 1048576)} MB.`)); } else chunks.push(c);
  });
  req.on('end', () => { if (!over) resolve(Buffer.concat(chunks)); });
  req.on('error', reject);
});
// A JSON object body. Requiring the JSON content type means another web page can't send one without the browser
// asking Lumen first (a CORS preflight, which Lumen never allows); every caller in the repo sends it.
const json = async (req) => {
  const b = await readBody(req);
  if (!b.length) return {};
  if (!/^application\/json\s*(;|$)/i.test(String(req.headers['content-type'] || ''))) throw httpError(415, 'Send the request as JSON.');
  let value;
  try { value = JSON.parse(b.toString('utf8')); } catch { throw httpError(400, 'The request was not valid JSON.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw httpError(400, 'The request must be a JSON object.');
  return value;
};

module.exports = { UPLOAD_LIMIT, httpError, json, readBody, send };
