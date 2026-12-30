// Writes a plain Excel file (.xlsx) without any outside library.
// sheets: [{name, widths:[..], rows:[[cell,...],...]}]
// cell: null | text | number | {v, s} where s is 'head', 'date', 'num', 'bold' or 'grey'.
const STYLES = { head: 1, date: 2, num: 3, bold: 4, grey: 5 };
const esc = s => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const col = n => n < 26 ? String.fromCharCode(65 + n) : col(Math.floor(n / 26) - 1) + col(n % 26);
export const dateCell = d => ({ v: Math.round(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5) + 25569, s: 'date' });

const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ n >>> 1 : n >>> 1; return n >>> 0; });
const crc = b => { let c = ~0; for (const x of b) c = CRC[(c ^ x) & 255] ^ c >>> 8; return ~c >>> 0; };

function zip(files) {
  const enc = new TextEncoder(), body = [], dir = [];
  let at = 0, dirSize = 0;
  const rec = (sig, len) => { const v = new DataView(new ArrayBuffer(len)); v.setUint32(0, sig, true); return v; };
  for (const [name, text] of files) {
    const nm = enc.encode(name), data = enc.encode(text), sum = crc(data);
    const common = (v, o) => { v.setUint16(o, 20, true); v.setUint16(o + 2, 0x0800, true); v.setUint32(o + 6, 0x5C210000, true);
      v.setUint32(o + 10, sum, true); v.setUint32(o + 14, data.length, true); v.setUint32(o + 18, data.length, true); v.setUint16(o + 22, nm.length, true); };
    const a = rec(0x04034b50, 30); common(a, 4);
    const c = rec(0x02014b50, 46); c.setUint16(4, 20, true); common(c, 6); c.setUint32(42, at, true);
    body.push(a, nm, data); dir.push(c, nm);
    at += 30 + nm.length + data.length; dirSize += 46 + nm.length;
  }
  const end = rec(0x06054b50, 22);
  end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, dirSize, true); end.setUint32(16, at, true);
  return new Blob([...body, ...dir, end], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006/';

function sheetXml({ rows, widths = [] }) {
  const cells = rows.map((r, y) => `<row r="${y + 1}">${r.map((c, x) => {
    const { v, s } = c !== null && typeof c === 'object' ? c : { v: c };
    if (v == null || v === '') return '';
    const at = `r="${col(x)}${y + 1}"${s ? ` s="${STYLES[s]}"` : ''}`;
    return typeof v === 'number' ? `<c ${at}><v>${v}</v></c>` : `<c ${at} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  }).join('')}</row>`).join('');
  const cols = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
  return `${X}<worksheet xmlns="${NS}">${cols}<sheetData>${cells}</sheetData></worksheet>`;
}

export function makeXlsx(sheets) {
  const ids = sheets.map((_, i) => i + 1);
  const font = extra => `<font>${extra}<sz val="11"/><name val="Phetsarath OT"/></font>`;
  return zip([
    ['[Content_Types].xml', `${X}<Types xmlns="${PKG}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${ids.map(i => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${X}<Relationships xmlns="${PKG}relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${X}<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${X}<Relationships xmlns="${PKG}relationships">${ids.map(i => `<Relationship Id="rId${i}" Type="${REL}/worksheet" Target="worksheets/sheet${i}.xml"/>`).join('')}<Relationship Id="rId${ids.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${X}<styleSheet xmlns="${NS}"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><fonts count="4">${font('')}${font('<b/>').replace('<sz', '<color rgb="FFFFFFFF"/><sz').replace('<color rgb="FFFFFFFF"/><sz val="11"/>', '<sz val="11"/><color rgb="FFFFFFFF"/>')}${font('<b/>')}${font('').replace('<sz val="11"/>', '<sz val="11"/><color rgb="FF7F7F7F"/>')}</fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1B4684"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="6"><xf xfId="0"/><xf fontId="1" fillId="2" applyFont="1" applyFill="1" xfId="0"/><xf numFmtId="164" applyNumberFormat="1" xfId="0"/><xf numFmtId="3" applyNumberFormat="1" xfId="0"/><xf fontId="2" numFmtId="3" applyFont="1" applyNumberFormat="1" xfId="0"/><xf fontId="3" applyFont="1" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)]),
  ]);
}
