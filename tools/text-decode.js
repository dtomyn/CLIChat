// Text of a CSV or TXT file, whatever encoding Excel saved it in. No dependencies, so any tool module can use it.

/**
 * Decode a file's bytes: UTF-16 with a byte-order mark (Excel's "Unicode text"), UTF-8 with or without a BOM, or
 * Windows-1252 (Excel's "CSV (Comma delimited)") when the bytes are not valid UTF-8. The BOM is never returned.
 */
function decodeText(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.toString('utf16le', 2);
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.toString('utf8', 3);
  const s = buf.toString('utf8');
  // A replacement character that is not in the file itself means the bytes were not UTF-8.
  return s.includes('\ufffd') && !buf.includes(Buffer.from([0xef, 0xbf, 0xbd])) ? new TextDecoder('windows-1252').decode(buf) : s;
}

module.exports = { decodeText };
