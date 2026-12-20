'use strict';
// A tiny PDF writer for tests: pages of lines in Helvetica, each line with its own font size, top to bottom.
// makePdf([[{ text, size, y? }...], ...]) → Buffer. Enough for the program map's PDF reader (text, size, page).

function makePdf(pages) {
  const objs = []; // index i is object i + 1
  const add = (body) => { objs.push(body); return objs.length; };
  const catalog = add(null), pagesObj = add(null), font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const esc = (s) => String(s).replace(/[\\()]/g, (c) => `\\${c}`);
  const kids = pages.map((lines) => {
    let y = 760;
    // A line with its own `y` (a footer, say) stands there; the others follow each other down the page.
    const ops = lines.map((l) => { const size = l.size || 11; if (l.y == null) y -= size * 1.6; return `BT /F1 ${size} Tf 72 ${l.y ?? y} Td (${esc(l.text)}) Tj ET`; }).join('\n');
    const stream = add(`<< /Length ${Buffer.byteLength(ops, 'latin1')} >>\nstream\n${ops}\nendstream`);
    return add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${stream} 0 R >>`);
  });
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n';
  const offsets = objs.map((body, i) => { const at = Buffer.byteLength(out, 'latin1'); out += `${i + 1} 0 obj\n${body}\nendobj\n`; return at; });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

module.exports = { makePdf };
