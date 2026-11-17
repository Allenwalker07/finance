/**
 * A small, synchronous .xlsx reader for export read-back (Deliverable 7). It reads exactly what the
 * file contains: the zip (fflate), the sheet list, shared strings, number formats (to recognise
 * dates) and each cell's stored value. Formula cells give their cached result.
 *
 * Why not ExcelJS: its reader runs on JSZip and an async SAX parser, and on the phone's JavaScript
 * engine (Hermes) every async step waits ~4.5 ms; reading back a 10,000-row export took over 27
 * seconds. Reading with a different parser from the one that wrote the file is also a more
 * independent check. (Tests still cross-check workbooks with ExcelJS and openpyxl.)
 */
import { strFromU8, unzipSync } from 'fflate';

export type CellValue = string | number | boolean | Date | null;

export interface XlsxSheet {
  name: string;
  /** Row number → column number → value (both 1-based). Empty cells are absent. */
  rows: Map<number, Map<number, CellValue>>;
}

export interface XlsxBook {
  sheetNames: string[];
  sheet(name: string): XlsxSheet | undefined;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENTITIES[e] ?? m),
  );
}

/**
 * Calls `fn` for each `<tag …>…</tag>` or `<tag …/>` in xml[from, to), with the attribute text and the
 * inner text (null when self-closing). Plain indexOf scanning: Hermes' regex engine overflowed its
 * stack on lazy `[\s\S]*?` matches over a 10,000-row sheet.
 */
function forEach(xml: string, tag: string, fn: (attrText: string, inner: string | null) => void, from = 0, to = xml.length): void {
  const open = `<${tag}`;
  const close = `</${tag}>`;
  let i = xml.indexOf(open, from);
  while (i !== -1 && i < to) {
    const next = xml.charCodeAt(i + open.length);
    // `<c` must not match `<cols`: the name ends at a space, '>' or '/'.
    if (next !== 32 && next !== 62 && next !== 47) {
      i = xml.indexOf(open, i + 1);
      continue;
    }
    const gt = xml.indexOf('>', i);
    if (gt === -1) throw new Error(`Unclosed <${tag}>`);
    if (xml.charCodeAt(gt - 1) === 47) {
      fn(xml.slice(i + open.length, gt - 1), null);
      i = xml.indexOf(open, gt);
    } else {
      const end = xml.indexOf(close, gt);
      if (end === -1) throw new Error(`Missing </${tag}>`);
      fn(xml.slice(i + open.length, gt), xml.slice(gt + 1, end));
      i = xml.indexOf(open, end);
    }
  }
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:]+)="([^"]*)"/g)) out[m[1]] = decode(m[2]);
  return out;
}

/** The text of every <t> inside an element (a shared string can be split into rich-text runs). */
function texts(xml: string): string {
  let s = '';
  forEach(xml, 't', (_, inner) => {
    if (inner) s += decode(inner);
  });
  return s;
}

/** Column letters → number: A → 1, AA → 27. */
function colNumber(ref: string): number {
  let n = 0;
  for (const ch of ref) {
    const c = ch.charCodeAt(0);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n;
}

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

/** A number format shows a date when it has day or year codes outside quotes and [conditions]. */
function isDateFormat(code: string): boolean {
  const bare = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '');
  return /[dy]/i.test(bare);
}

/** Excel's serial day number (1900 system) → the UTC instant ExcelJS wrote it from. */
function excelDate(serial: number): Date {
  return new Date(Math.round((serial - 25569) * 86_400_000));
}

export function readXlsx(bytes: Uint8Array): XlsxBook {
  const files = unzipSync(bytes);
  const text = (path: string) => {
    const f = files[path];
    if (!f) throw new Error(`${path} is missing`);
    return strFromU8(f);
  };

  const shared: string[] = [];
  if (files['xl/sharedStrings.xml']) forEach(text('xl/sharedStrings.xml'), 'si', (_, inner) => shared.push(texts(inner ?? '')));

  // Which cell styles are dates: cellXfs[i].numFmtId → built-in date, or a custom date format.
  const dateStyle: boolean[] = [];
  if (files['xl/styles.xml']) {
    const styles = text('xl/styles.xml');
    const custom = new Map<number, string>();
    forEach(styles, 'numFmt', (t) => {
      const a = attrs(t);
      custom.set(Number(a.numFmtId), a.formatCode ?? '');
    });
    forEach(styles, 'cellXfs', (_, xfs) =>
      forEach(xfs ?? '', 'xf', (t) => {
        const id = Number(attrs(t).numFmtId ?? 0);
        dateStyle.push(BUILTIN_DATE_FORMATS.has(id) || (custom.has(id) && isDateFormat(custom.get(id)!)));
      }),
    );
  }

  const rels = new Map<string, string>();
  forEach(text('xl/_rels/workbook.xml.rels'), 'Relationship', (t) => {
    const a = attrs(t);
    rels.set(a.Id, a.Target.replace(/^\/?(xl\/)?/, 'xl/'));
  });
  const paths = new Map<string, string>();
  forEach(text('xl/workbook.xml'), 'sheet', (t) => {
    const a = attrs(t);
    const target = rels.get(a['r:id']);
    if (target) paths.set(a.name, target);
  });

  const cache = new Map<string, XlsxSheet>();
  const parse = (name: string, xml: string): XlsxSheet => {
    const rows = new Map<number, Map<number, CellValue>>();
    forEach(xml, 'row', (rowAttrs, rowInner) => {
      const rowNo = Number(attrs(rowAttrs).r);
      const cells = new Map<number, CellValue>();
      let col = 0;
      forEach(rowInner ?? '', 'c', (cellAttrs, cellInner) => {
        const a = attrs(cellAttrs);
        col = a.r ? colNumber(a.r) : col + 1;
        const inner = cellInner ?? '';
        const vs = inner.indexOf('<v>');
        const v = vs === -1 ? undefined : inner.slice(vs + 3, inner.indexOf('</v>', vs));
        let value: CellValue = null;
        switch (a.t) {
          case 's':
            value = v == null ? null : (shared[Number(v)] ?? null);
            break;
          case 'str':
          case 'e':
            value = v == null ? null : decode(v);
            break;
          case 'inlineStr':
            value = texts(inner);
            break;
          case 'b':
            value = v === '1';
            break;
          default:
            if (v != null && v !== '') {
              const n = Number(v);
              value = dateStyle[Number(a.s ?? 0)] ? excelDate(n) : n;
            }
        }
        if (value !== null) cells.set(col, value);
      });
      rows.set(rowNo, cells);
    });
    return { name, rows };
  };

  return {
    sheetNames: [...paths.keys()],
    sheet(name) {
      const path = paths.get(name);
      if (!path) return undefined;
      if (!cache.has(name)) cache.set(name, parse(name, text(path)));
      return cache.get(name);
    },
  };
}

/** A cell's value, or null when empty. */
export function cellAt(s: XlsxSheet | undefined, row: number, col: number): CellValue {
  return s?.rows.get(row)?.get(col) ?? null;
}

/** Rows in order, each with its cells. */
export function eachRow(s: XlsxSheet | undefined, fn: (cells: Map<number, CellValue>, rowNo: number) => void): void {
  if (!s) return;
  for (const n of [...s.rows.keys()].sort((a, b) => a - b)) fn(s.rows.get(n)!, n);
}
