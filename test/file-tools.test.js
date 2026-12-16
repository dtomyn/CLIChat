// Excel, Word and plan file tools: what read_spreadsheet shows, formulas only where intended, CSV dates, snapshots
// before a file is replaced, macro workbooks, output-name checks and oversized Word files.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-file-tools-'));
const root = path.join(temp, 'project');
fs.mkdirSync(root);
process.env.OFFICE_MCP_ROOT = root; // read once by office-mcp when it is required below
delete process.env.OFFICE_MCP_READONLY;
delete process.env.LUMEN_SNAPSHOT_DIR;
const excel = require('../tools/excel');
const docx = require('../tools/docx');
const { TOOLS } = require('../tools/office-mcp');
const tool = (name) => TOOLS.find((t) => t.name === name);
test.after(() => { delete process.env.OFFICE_MCP_ROOT; delete process.env.LUMEN_SNAPSHOT_DIR; fs.rmSync(temp, { recursive: true, force: true }); });

/** Runs fn with LUMEN_SNAPSHOT_DIR set to the snapshot folder of a reply, as an editing chat does. */
async function inEditingChat(message, fn) {
  process.env.LUMEN_SNAPSHOT_DIR = path.join(root, '.lumen', 'snapshots', message);
  try { return await fn(process.env.LUMEN_SNAPSHOT_DIR); } finally { delete process.env.LUMEN_SNAPSHOT_DIR; }
}

test('read_spreadsheet shows merged cells once and keeps the time of day', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Budget');
  ws.addRow(['Item', 'When', 'Amount']);
  ws.addRow(['Licences', new Date(Date.UTC(2026, 2, 5)), 50000]);
  ws.addRow(['Support', new Date(Date.UTC(2026, 2, 5, 14, 30)), null]);
  ws.addRow(['Travel', new Date(Date.UTC(1899, 11, 30, 9, 15)), null]); // a time-only cell
  ws.mergeCells('C2:C4');
  const file = path.join(root, 'budget.xlsx');
  await wb.xlsx.writeFile(file);
  const text = await excel.read(file);
  assert.match(text, /^2 \| Licences \| 2026-03-05 \| 50000$/m);
  assert.match(text, /^3 \| Support \| 2026-03-05 14:30 \| \(merged with C2\)$/m);
  assert.match(text, /^4 \| Travel \| 09:15 \| \(merged with C2\)$/m);
  assert.equal((text.match(/50000/g) || []).length, 1, 'the merged amount is shown once, so it is not added up three times');
});

test('cellText is always a string, for rich text, hyperlinks (also with rich text), formulas and errors', () => {
  const c = (value) => excel.cellText({ value });
  assert.equal(c({ text: { richText: [{ text: 'Release ' }, { font: { bold: true }, text: 'notes' }] }, hyperlink: 'https://example.com' }), 'Release notes');
  assert.equal(c({ text: '', hyperlink: 'https://example.com/x' }), 'https://example.com/x');
  assert.equal(c({ richText: [{ text: 'a' }, { text: 'b' }] }), 'ab');
  assert.equal(c({ formula: 'A1', result: { richText: [{ text: 'rt' }] } }), 'rt ⟨=A1⟩');
  assert.equal(c({ formula: 'A1', result: { error: '#REF!' } }), '#REF! ⟨=A1⟩');
  assert.equal(c({ formula: 'A1', result: new Date(Date.UTC(2026, 10, 15)) }), '2026-11-15 ⟨=A1⟩');
  assert.equal(c({ error: '#N/A' }), '#N/A');
  assert.equal(c(12.345678), '12.3457');
  assert.equal(c(new Date(Date.UTC(2026, 0, 2))), '2026-01-02');
  for (const v of [{ text: { richText: [{ text: 'x' }] }, hyperlink: 'h' }, { formula: 'A1', result: { richText: [] } }, { unknown: 1 }, true]) assert.equal(typeof c(v), 'string');
});

test('a leading "=" is a formula by default, but text in text columns and in data that is not ours', async () => {
  const sheets = [{ name: 'S', columns: [{ header: 'Value' }, { header: 'Note', format: 'text' }], rows: [['=1+1', '=2+2']] }];
  const read = async (file) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(file); return wb.worksheets[0].getRow(2); };
  const a = path.join(root, 'formulas.xlsx'), b = path.join(root, 'no-formulas.xlsx');
  await excel.write(a, sheets, { recalculate: false });
  await excel.write(b, sheets, { recalculate: false, formulas: false });
  const ra = await read(a), rb = await read(b);
  assert.equal(ra.getCell(1).formula, '1+1');
  assert.equal(ra.getCell(2).formula, undefined); assert.equal(excel.cellText(ra.getCell(2)), '=2+2');
  assert.equal(rb.getCell(1).formula, undefined); assert.equal(excel.cellText(rb.getCell(1)), '=1+1');
  const csv = path.join(root, 'no-formulas.csv');
  await excel.write(csv, [{ name: 'S', columns: ['Title'], rows: [['=HYPERLINK("x")'], ['plain']] }], { formulas: false });
  assert.equal(fs.readFileSync(csv, 'utf8').split(/\r?\n/)[1], '"=HYPERLINK(""x"")"', 'the text as written, not a JSON object and not blank');
});

test('CSV dates are read as UTC calendar dates, like .xlsx dates, and keep their day when the CSV is saved again', async () => {
  const file = path.join(root, 'dates.csv');
  fs.writeFileSync(file, 'Due,Name,Count,Flag,Code\n2026-11-15,Alpha,12,true,#N/A\n11-16-2026,Beta,,false,x\n2026-11-17T14:30:00,Gamma,3.5,,y\n2026-02-30,Delta,1,,z\n');
  const wb = await excel.open(file);
  const ws = wb.worksheets[0];
  assert.equal(ws.name, 'sheet1', 'the sheet name is unchanged: callers pick CSV sheets by name');
  assert.equal(ws.getCell('A2').value.getTime(), Date.UTC(2026, 10, 15));
  assert.equal(ws.getCell('A3').value.getTime(), Date.UTC(2026, 10, 16));
  assert.equal(ws.getCell('A4').value.getTime(), Date.UTC(2026, 10, 17, 14, 30));
  assert.equal(ws.getCell('A5').value, '2026-02-30', 'not a real date: kept as text');
  assert.equal(ws.getCell('C2').value, 12); assert.equal(ws.getCell('C3').value, null);
  assert.equal(ws.getCell('D2').value, true); assert.deepEqual(ws.getCell('E2').value, { error: '#N/A' });
  await excel.update(file, { updates: [{ cell: 'B2', value: 'Alpha 2' }] });
  const saved = fs.readFileSync(file, 'utf8');
  assert.match(saved, /^2026-11-15T00:00:00Z,Alpha 2,/m);
  assert.doesNotMatch(saved, /2026-11-14/);
});

test('replacing a file in an editing chat keeps the original once under the reply snapshot', async () => {
  const sheets = (v) => [{ name: 'S', columns: ['V'], rows: [[v]] }];
  const file = path.join(root, 'report.csv');
  await excel.write(file, sheets('first'));
  const other = path.join(root, 'other.csv');
  await excel.write(other, sheets('other original'));
  await inEditingChat('m1', async (dir) => {
    await excel.write(file, sheets('second'));
    await excel.write(file, sheets('third'));
    assert.match(fs.readFileSync(path.join(dir, 'report.csv'), 'utf8'), /first/, 'the original, not the in-between version');
    // update with saveAs onto another existing file keeps that file's original too.
    await excel.update(file, { updates: [{ cell: 'A2', value: 'changed' }], saveAs: 'other.csv' });
    assert.match(fs.readFileSync(path.join(dir, 'other.csv'), 'utf8'), /other original/);
    assert.match(fs.readFileSync(other, 'utf8'), /changed/);
    // A new file has nothing to keep.
    await excel.write(path.join(root, 'new.csv'), sheets('x'));
    assert.equal(fs.existsSync(path.join(dir, 'new.csv')), false);
    // The reply's log (for Undo, intent 85): each file once, as first written; the new file as created.
    const log = require('../tools/snapshot').readLog(dir).map((e) => [path.basename(e.path), e.existed, e.before ? path.relative(dir, e.before) : null]);
    assert.deepEqual(log, [['report.csv', true, 'report.csv'], ['other.csv', true, 'other.csv'], ['new.csv', false, null]]);
  });
});

test('project_plan_to_spreadsheet saves .xlsx inside the folder and keeps a tracker it replaces', async () => {
  fs.copyFileSync(path.join(__dirname, '..', 'demo', 'Contoso CRM Migration.xml'), path.join(root, 'plan.xml'));
  const run = (output) => tool('project_plan_to_spreadsheet').run({ path: 'plan.xml', output });
  await assert.rejects(async () => run('tracker.csv'), /\.xlsx/);
  await assert.rejects(async () => run('../tracker.xlsx'), /outside the project folder/);
  await run('tracker.xlsx');
  const first = fs.readFileSync(path.join(root, 'tracker.xlsx'));
  await inEditingChat('m2', async (dir) => {
    await run('tracker.xlsx');
    assert.deepEqual(fs.readFileSync(path.join(dir, 'tracker.xlsx')), first);
  });
});

test('create_spreadsheet and update_project_plan refuse names that would lose data', async () => {
  const sheets = [{ name: 'S', columns: ['A'], rows: [['x']] }];
  await assert.rejects(async () => tool('create_spreadsheet').run({ path: 'macro.xlsm', sheets }), /\.xlsx file \(or \.csv\)/);
  await assert.rejects(async () => tool('create_spreadsheet').run({ path: 'notes.txt', sheets }), /\.xlsx file \(or \.csv\)/);
  assert.equal(fs.existsSync(path.join(root, 'macro.xlsm')), false);
  const plan = path.join(root, 'plan.xml');
  if (!fs.existsSync(plan)) fs.copyFileSync(path.join(__dirname, '..', 'demo', 'Contoso CRM Migration.xml'), plan);
  const before = fs.readFileSync(plan);
  for (const saveAs of ['plan.xml', './plan.xml', 'plan.mpp']) {
    await assert.rejects(async () => tool('update_project_plan').run({ path: 'plan.xml', saveAs, updates: [{ taskId: 1, percentComplete: 50 }] }), /names the plan itself/, saveAs);
  }
  assert.deepEqual(fs.readFileSync(plan), before);
});

test('a macro-enabled workbook is never saved in place (its macros would be lost)', async () => {
  const plain = path.join(temp, 'plain.xlsx');
  await excel.write(plain, [{ name: 'S', columns: ['A'], rows: [[1]] }], { recalculate: false });
  const zip = await JSZip.loadAsync(fs.readFileSync(plain));
  zip.file('xl/vbaProject.bin', Buffer.from('fake vba project'));
  const types = await zip.file('[Content_Types].xml').async('string');
  zip.file('[Content_Types].xml', types.replace('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml', 'application/vnd.ms-excel.sheet.macroEnabled.main+xml').replace('</Types>', '<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/></Types>'));
  const xlsm = path.join(root, 'macros.xlsm');
  fs.writeFileSync(xlsm, await zip.generateAsync({ type: 'nodebuffer' }));
  const before = fs.readFileSync(xlsm);
  await assert.rejects(excel.update(xlsm, { updates: [{ cell: 'A2', value: 2 }] }), (e) => e.friendly && /macro-enabled workbook \(\.xlsm\)[\s\S]*saveAs a name ending in \.xlsx/.test(e.message));
  await assert.rejects(excel.update(xlsm, { updates: [{ cell: 'A2', value: 2 }], saveAs: 'other.xlsm' }), /macro-enabled/);
  assert.deepEqual(fs.readFileSync(xlsm), before);
});

test('a Word file that claims to unpack to more than 200 MB is refused before it is unpacked', async () => {
  const zip = new JSZip();
  zip.file('word/document.xml', '<w:document><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:body></w:document>', { createFolders: false }); // one entry
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const file = path.join(root, 'small.docx');
  fs.writeFileSync(file, buf);
  assert.match(docx.readDocument(file), /Hello/);
  let eocd = buf.length - 22; while (buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  buf.writeUInt32LE(300 * 1024 * 1024, buf.readUInt32LE(eocd + 16) + 24); // the central directory's uncompressed size
  fs.writeFileSync(file, buf);
  assert.throws(() => docx.readDocument(file), (e) => e.friendly && /too large to read/.test(e.message));
});
