import { strToU8, Zip, ZipDeflate } from 'fflate';
import type { ReportCell, ReportTable } from './attendanceReport';

const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relationships = 'http://schemas.openxmlformats.org/package/2006/relationships';
const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

const grid = '<border>' + ['left', 'right', 'top', 'bottom'].map(side =>
  `<${side} style="thin"><color rgb="FFE5E7EB"/></${side}>`).join('') + '<diagonal/></border>';
const styles = (expenses: boolean) => xml + `<styleSheet xmlns="${spreadsheet}">
<numFmts count="4"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd hh:mm:ss"/><numFmt numFmtId="166" formatCode="[h]:mm:ss"/><numFmt numFmtId="167" formatCode="#,##0.00${expenses ? '&quot; BDT&quot;' : ''}"/></numFmts>
<fonts count="3">
<font><sz val="11"/><color rgb="FF1F2937"/><name val="Calibri"/></font>
<font><b/><sz val="12"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FF9A3412"/><name val="Calibri"/></font>
</fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFC2410C"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFF7ED"/></patternFill></fill></fills>
<borders count="${expenses ? 2 : 1}"><border><left/><right/><top/><bottom/><diagonal/></border>${expenses ? grid : ''}</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="9">${[[0,0,0],[1,2,0],[2,3,0],[0,0,164],[0,0,165],[0,0,166],[2,3,166],[0,0,167],[2,3,167]].map(([font,fill,fmt]) =>
  `<xf fontId="${font}" fillId="${fill}" numFmtId="${fmt}" borderId="${expenses ? 1 : 0}" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1"` +
  (expenses ? ' applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' : '/>')).join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

function escapeXml(text: string) {
  return text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const letter = (column: number) => String.fromCharCode(65 + column);
function rowXml(values: ReportCell[], row: number, style = 0, widths?: number[]) {
  let height = row === 1 ? 30 : style ? 24 : 18;
  const cells = values.map((value, i) => {
    const ref = letter(i) + row;
    if (widths && typeof value === 'string' && (value.length > widths[i] - 3 || /[\r\n]/.test(value))) {
      const lines = value.split(/\r?\n/).reduce((n, part) => n + Math.max(1, Math.ceil(part.length / (widths[i] - 3))), 0);
      height = Math.max(height, Math.min(405, 6 + lines * 16));
    }
    // All user input is inline string data. No formulas or hyperlinks are generated.
    if (typeof value === 'string') return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
    const format = typeof value === 'number' ? style : { date: 3, timestamp: 4, duration: style ? 6 : 5, bdt: style ? 8 : 7 }[value.format];
    return `<c r="${ref}" s="${format}"><v>${typeof value === 'number' ? value : value.value}</v></c>`;
  });
  return `<row r="${row}" ht="${height}" customHeight="1">${cells.join('')}</row>`;
}

function csvRow(values: ReportCell[]) {
  return values.map(value => {
    const text = typeof value === 'object' ? value.text : String(value);
    // Quote every field and neutralize spreadsheet operators even after spaces or control characters.
    const safe = /^[\s\x00-\x1f\u200b-\u200f]*[=+@\-＝＋－＠]|^[\t\r\n]/.test(text) ? '\t' + text : text;
    return '"' + safe.replace(/"/g, '""') + '"';
  }).join(',') + '\r\n';
}

function joinChunks(chunks: Uint8Array[]) {
  const bytes = new Uint8Array(chunks.reduce((n, chunk) => n + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}

// Flush batches so even long reports do not hold a second full worksheet in memory.
async function writeRows(table: ReportTable, write: (text: string) => void, check: () => void, excel: boolean, wrap = false) {
  let n = 2, batch = '';
  for (const row of table.rows) {
    n++;
    batch += excel ? rowXml(row, n, 0, wrap ? table.widths : undefined) : csvRow(row);
    if (n % 256 === 0) {
      write(batch);
      batch = '';
      await new Promise(resolve => setTimeout(resolve, 0));
      check();
    }
  }
  if (table.total) batch += excel ? rowXml(table.total, n + 1, 2) : csvRow(table.total);
  write(batch);
  return n;
}

export async function reportBytes(tables: ReportTable[], format: 'csv' | 'xlsx', check: () => void,
  details = tables[2], design: 'attendance' | 'expenses' = 'attendance') {
  const expenses = design === 'expenses';
  const chunks: Uint8Array[] = [];
  if (format === 'csv') {
    chunks.push(strToU8('\ufeff' + csvRow(details.headings)));
    await writeRows(details, text => chunks.push(strToU8(text)), check, false);
    return joinChunks(chunks);
  }

  const archive = new Zip((error, bytes) => {
    if (error) throw error;
    chunks.push(bytes);
  });
  function entry(name: string) {
    const file = new ZipDeflate(name, { level: 3 });
    archive.add(file);
    return (text: string, final = true) => file.push(strToU8(text), final);
  }
  const parts = tables.map((_, i) => `worksheets/sheet${i + 1}.xml`);
  entry('[Content_Types].xml')(xml + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>
    <Override PartName="/xl/workbook.xml" ContentType="${mime}.sheet.main+xml"/>
    <Override PartName="/xl/styles.xml" ContentType="${mime}.styles+xml"/>
    ${parts.map(part => `<Override PartName="/xl/${part}" ContentType="${mime}.worksheet+xml"/>`).join('')}</Types>`);
  entry('_rels/.rels')(xml + `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  entry('xl/workbook.xml')(xml + `<workbook xmlns="${spreadsheet}" xmlns:r="${office}"><sheets>${tables.map((table, i) =>
    `<sheet name="${escapeXml(table.title)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
  entry('xl/_rels/workbook.xml.rels')(xml + `<Relationships xmlns="${relationships}">
    <Relationship Id="styles" Type="${office}/styles" Target="styles.xml"/>
    ${parts.map((part, i) => `<Relationship Id="rId${i + 1}" Type="${office}/worksheet" Target="${part}"/>`).join('')}</Relationships>`);
  entry('xl/styles.xml')(styles(expenses));
  for (const [i, table] of tables.entries()) {
    const write = entry('xl/' + parts[i]);
    const last = letter(table.headings.length - 1);
    write(xml + `<worksheet xmlns="${spreadsheet}"><sheetViews><sheetView workbookViewId="0">
      <pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
      <cols>${table.widths.map((width, j) => `<col min="${j + 1}" max="${j + 1}" width="${width}" customWidth="1"/>`).join('')}</cols>
      <sheetData>` + rowXml(['FieldTrack  /  ' + table.title], 1, 1) + rowXml(table.headings, 2, expenses ? 1 : 2), false);
    const end = await writeRows(table, text => write(text, false), check, true, expenses);
    write(`</sheetData><autoFilter ref="A2:${last}${end}"/><mergeCells count="1"><mergeCell ref="A1:${last}1"/></mergeCells></worksheet>`);
  }
  archive.end();
  return joinChunks(chunks);
}
