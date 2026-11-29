import {
  Axis,
  DataLayout,
  IDENTITY_SCALING,
  OutputType,
  Scaling,
  XDFDefinition,
  XDFItem,
  XdfPatchEntry,
  createScaling,
} from './types';

function parseHexBytes(hexStr: string | undefined): number[] {
  if (!hexStr) return [];
  const cleaned = hexStr.replace(/0x/gi, '').replace(/[^0-9a-fA-F]/g, '');
  const out: number[] = [];
  for (let i = 0; i + 1 < cleaned.length; i += 2) {
    const byte = parseInt(cleaned.slice(i, i + 2), 16);
    if (Number.isFinite(byte)) out.push(byte & 0xff);
  }
  return out;
}

function encodeHexBytes(bytes: number[]): string {
  return bytes.map((b) => (b & 0xff).toString(16).toUpperCase().padStart(2, '0')).join('');
}

function parseIntAttr(val: string | undefined, fallback = 0): number {
  if (!val) return fallback;
  const s = val.trim();
  if (s.startsWith('0x') || s.startsWith('0X')) {
    const n = parseInt(s.slice(2), 16);
    return Number.isFinite(n) ? n : fallback;
  }
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? n : fallback;
}

function unescapeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isTagBoundary(ch: string | undefined): boolean {
  return (
    ch === undefined ||
    ch === '>' ||
    ch === '/' ||
    ch === ' ' ||
    ch === '\t' ||
    ch === '\n' ||
    ch === '\r'
  );
}

function extractTagText(xml: string, tag: string): string {
  const lower = xml.toLowerCase();
  const tagLower = tag.toLowerCase();
  const openNeedle = `<${tagLower}`;
  const closeNeedle = `</${tagLower}>`;
  let pos = 0;
  while (pos < lower.length) {
    const start = lower.indexOf(openNeedle, pos);
    if (start === -1) return '';
    const afterName = start + openNeedle.length;
    if (!isTagBoundary(lower[afterName])) {
      pos = afterName;
      continue;
    }
    const openEnd = lower.indexOf('>', afterName);
    if (openEnd === -1) return '';
    if (lower[openEnd - 1] === '/') {
      pos = openEnd + 1;
      continue;
    }
    const closeStart = lower.indexOf(closeNeedle, openEnd + 1);
    if (closeStart === -1) return '';
    return unescapeXml(xml.slice(openEnd + 1, closeStart).trim());
  }
  return '';
}

const MAX_DIM = 1024;

function parseAttrs(attrStr: string): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  const re = /([A-Za-z0-9_:-]+)\s*=\s*"([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrStr)) !== null) {
    out[m[1].toLowerCase()] = unescapeXml(m[2]);
  }
  return out;
}

function extractBlocks(xml: string, tag: string): Array<{ attrs: Record<string, string>; body: string }> {
  const out: Array<{ attrs: Record<string, string>; body: string }> = [];
  const lower = xml.toLowerCase();
  const tagLower = tag.toLowerCase();
  const openNeedle = `<${tagLower}`;
  const closeNeedle = `</${tagLower}>`;
  let pos = 0;
  while (pos < lower.length) {
    const start = lower.indexOf(openNeedle, pos);
    if (start === -1) break;
    const afterName = start + openNeedle.length;
    if (!isTagBoundary(lower[afterName])) {
      pos = afterName;
      continue;
    }
    const openEnd = lower.indexOf('>', afterName);
    if (openEnd === -1) break;
    if (lower[openEnd - 1] === '/') {
      pos = openEnd + 1;
      continue;
    }
    const closeStart = lower.indexOf(closeNeedle, openEnd + 1);
    if (closeStart === -1) break;
    out.push({
      attrs: parseAttrs(xml.slice(afterName, openEnd)),
      body: xml.slice(openEnd + 1, closeStart),
    });
    pos = closeStart + closeNeedle.length;
  }
  return out;
}

interface XdfDefaults {
  bits: number;
  signed: boolean;
  lsbFirst: boolean;
  isFloat: boolean;
}

const DEFAULT_XDF_DEFAULTS: XdfDefaults = {
  bits: 8,
  signed: false,
  lsbFirst: false,
  isFloat: false,
};

function parseEmbeddedData(
  xml: string,
  baseOffset: number,
  defaultRows: number,
  defaultCols: number,
  defaults: XdfDefaults = DEFAULT_XDF_DEFAULTS,
): DataLayout | null {
  const m = xml.match(/<EMBEDDEDDATA\b([^>]*)\/?>/i);
  if (!m) return null;
  const a = parseAttrs(m[1]);
  const rawAddr = parseIntAttr(a.mmedaddress, -1);
  if (rawAddr < 0) return null;
  const hasTypeFlags = a.mmedtypeflags !== undefined;
  const flags = hasTypeFlags ? parseIntAttr(a.mmedtypeflags, 0) : 0;
  const bits = Math.max(8, parseIntAttr(a.mmedelementsizebits, defaults.bits));
  const rows = Math.min(MAX_DIM, Math.max(1, parseIntAttr(a.mmedrowcount, defaultRows)));
  const cols = Math.min(MAX_DIM, Math.max(1, parseIntAttr(a.mmedcolcount, defaultCols)));
  return {
    address: rawAddr + baseOffset,
    bits,
    signed: hasTypeFlags ? (flags & 0x01) !== 0 : defaults.signed,
    lsbFirst: hasTypeFlags ? (flags & 0x02) !== 0 : defaults.lsbFirst,
    columnMajor: hasTypeFlags ? (flags & 0x04) !== 0 : false,
    isFloat: hasTypeFlags ? (flags & 0x10000) !== 0 : defaults.isFloat,
    rows,
    cols,
  };
}

function parseScalingFromBlock(xml: string): Scaling {
  const mathMatch = xml.match(/<MATH\b([^>]*)>/i);
  const equation = mathMatch ? parseAttrs(mathMatch[1]).equation || 'X' : 'X';
  const units = extractTagText(xml, 'units');
  const decText = extractTagText(xml, 'decimalpl');
  const decimals = decText ? Math.max(0, parseInt(decText, 10) || 0) : 0;
  const outText = extractTagText(xml, 'outputtype');
  const outNum = outText ? parseInt(outText, 10) : 1;
  const output: OutputType = outNum === 2 || outNum === 3 || outNum === 4 ? outNum : 1;
  return createScaling(equation, units, decimals, output);
}

/**
 * Pure TypeScript TunerPro XDF parser (works identically in Browser, Node, and Web Workers).
 */
export function parseXDF(xmlText: string): XDFDefinition {
  const headerBlocks = extractBlocks(xmlText, 'XDFHEADER');
  const header = headerBlocks[0]?.body ?? '';

  const title = extractTagText(header, 'deftitle') || 'XDF Definition';
  const description = extractTagText(header, 'description');

  let baseOffset = 0;
  const baseMatch = header.match(/<BASEOFFSET\b([^>]*)\/?>/i);
  if (baseMatch) {
    const ba = parseAttrs(baseMatch[1]);
    const off = parseIntAttr(ba.offset, 0);
    const sub = parseIntAttr(ba.subtract, 0);
    baseOffset = sub ? -off : off;
  }

  const defaults: XdfDefaults = { ...DEFAULT_XDF_DEFAULTS };
  const defaultsMatch = header.match(/<DEFAULTS\b([^>]*)\/?>/i);
  if (defaultsMatch) {
    const da = parseAttrs(defaultsMatch[1]);
    if (da.datasizeinbits !== undefined) {
      defaults.bits = Math.max(8, parseIntAttr(da.datasizeinbits, defaults.bits));
    }
    if (da.signed !== undefined) {
      defaults.signed = parseIntAttr(da.signed, 0) !== 0;
    }
    if (da.lsbfirst !== undefined) {
      defaults.lsbFirst = parseIntAttr(da.lsbfirst, 0) !== 0;
    }
    if (da.float !== undefined) {
      defaults.isFloat = parseIntAttr(da.float, 0) !== 0;
    }
  }

  const categories: Record<number, string> = {};
  const catRe = /<CATEGORY\b([^>]*)\/?>/gi;
  let cm: RegExpExecArray | null;
  while ((cm = catRe.exec(header)) !== null) {
    const ca = parseAttrs(cm[1]);
    const idx = parseIntAttr(ca.index, -1);
    if (idx >= 0 && ca.name) categories[idx] = ca.name;
  }

  const items: XDFItem[] = [];
  let nextId = 0;

  const parseCategoryRefs = (body: string): number[] => {
    const refs: number[] = [];
    const rRe = /<CATEGORYMEM\b([^>]*)\/?>/gi;
    let rm: RegExpExecArray | null;
    while ((rm = rRe.exec(body)) !== null) {
      const ra = parseAttrs(rm[1]);
      const cat = parseIntAttr(ra.category, -1);
      if (cat >= 1) refs.push(cat - 1);
    }
    return refs;
  };

  // Parse XDFTABLE
  for (const tbl of extractBlocks(xmlText, 'XDFTABLE')) {
    const tTitle = extractTagText(tbl.body, 'title') || `Table ${nextId + 1}`;
    const tDesc = extractTagText(tbl.body, 'description');
    const cats = parseCategoryRefs(tbl.body);
    const axes = extractBlocks(tbl.body, 'XDFAXIS');

    const axisById: Record<string, { attrs: Record<string, string>; body: string }> = {};
    for (const ax of axes) {
      const id = (ax.attrs.id || '').toLowerCase();
      if (id) axisById[id] = ax;
    }

    const parseAxis = (axBlock?: { attrs: Record<string, string>; body: string }): Axis => {
      if (!axBlock) return { source: { kind: 'none' }, count: 1, scaling: IDENTITY_SCALING };
      const count = Math.min(MAX_DIM, Math.max(1, parseIntAttr(extractTagText(axBlock.body, 'indexcount'), 1)));
      const scaling = parseScalingFromBlock(axBlock.body);
      const embedded = parseEmbeddedData(axBlock.body, baseOffset, 1, count, defaults);
      if (embedded) {
        return { source: { kind: 'data', layout: { ...embedded, rows: 1, cols: count } }, count, scaling };
      }
      const labels: string[] = [];
      const lRe = /<LABEL\b([^>]*)\/?>/gi;
      let lm: RegExpExecArray | null;
      while ((lm = lRe.exec(axBlock.body)) !== null) {
        const la = parseAttrs(lm[1]);
        const idx = parseIntAttr(la.index, labels.length);
        if (idx >= 0 && idx < MAX_DIM) {
          labels[idx] = la.value ?? String(idx);
        }
      }
      if (labels.length > 0) {
        return { source: { kind: 'labels', labels }, count: Math.min(MAX_DIM, Math.max(count, labels.length)), scaling };
      }
      return { source: { kind: 'none' }, count, scaling };
    };

    const xAxis = parseAxis(axisById.x);
    const yAxis = parseAxis(axisById.y);
    const zBlock = axisById.z;
    if (!zBlock) continue;

    const zLayout = parseEmbeddedData(zBlock.body, baseOffset, yAxis.count, xAxis.count, defaults);
    if (!zLayout) continue;

    items.push({
      id: nextId++,
      title: tTitle,
      description: tDesc,
      categories: cats,
      itemKind: { kind: 'table', x: xAxis, y: yAxis },
      data: { ...zLayout, rows: yAxis.count, cols: xAxis.count },
      scaling: parseScalingFromBlock(zBlock.body),
    });
  }

  // Parse XDFCONSTANT
  for (const con of extractBlocks(xmlText, 'XDFCONSTANT')) {
    const layout = parseEmbeddedData(con.body, baseOffset, 1, 1, defaults);
    if (!layout) continue;
    items.push({
      id: nextId++,
      title: extractTagText(con.body, 'title') || `Constant ${nextId + 1}`,
      description: extractTagText(con.body, 'description'),
      categories: parseCategoryRefs(con.body),
      itemKind: { kind: 'constant' },
      data: { ...layout, rows: 1, cols: 1 },
      scaling: parseScalingFromBlock(con.body),
    });
  }

  // Parse XDFFLAG
  for (const flg of extractBlocks(xmlText, 'XDFFLAG')) {
    const layout = parseEmbeddedData(flg.body, baseOffset, 1, 1, defaults);
    if (!layout) continue;
    const mask = parseIntAttr(extractTagText(flg.body, 'mask'), 1);
    const flagAttr = flg.attrs.flags ?? extractTagText(flg.body, 'flags');
    const flagBits = parseIntAttr(flagAttr, 0);
    const invert = Boolean(flagBits & 0x1);
    items.push({
      id: nextId++,
      title: extractTagText(flg.body, 'title') || `Flag ${nextId + 1}`,
      description: extractTagText(flg.body, 'description'),
      categories: parseCategoryRefs(flg.body),
      itemKind: { kind: 'flag', mask, invert },
      data: { ...layout, rows: 1, cols: 1 },
      scaling: IDENTITY_SCALING,
    });
  }

  // Parse XDFPATCH
  for (const pch of extractBlocks(xmlText, 'XDFPATCH')) {
    const entries: XdfPatchEntry[] = [];
    const eRe = /<XDFPATCHENTRY\b([^>]*)\/?>/gi;
    let em: RegExpExecArray | null;
    while ((em = eRe.exec(pch.body)) !== null) {
      const ea = parseAttrs(em[1]);
      const rawAddr = parseIntAttr(ea.address, -1);
      if (rawAddr < 0) continue;
      const patchBytes = parseHexBytes(ea.patchdata);
      const baseBytes = parseHexBytes(ea.basedata);
      const dataSize = parseIntAttr(ea.datasize, Math.max(patchBytes.length, baseBytes.length));
      if (patchBytes.length === 0 && baseBytes.length === 0 && dataSize <= 0) continue;
      entries.push({
        address: rawAddr + baseOffset,
        patchBytes,
        baseBytes,
        ...(ea.name ? { name: ea.name } : {}),
      });
    }
    if (entries.length === 0) continue;
    const firstAddr = entries[0].address;
    const totalBytes = entries.reduce(
      (acc, e) => acc + Math.max(1, e.patchBytes.length, e.baseBytes.length),
      0,
    );
    items.push({
      id: nextId++,
      title: extractTagText(pch.body, 'title') || `Patch ${nextId + 1}`,
      description: extractTagText(pch.body, 'description'),
      categories: parseCategoryRefs(pch.body),
      itemKind: { kind: 'patch', entries },
      patchEntries: entries,
      data: {
        address: firstAddr,
        bits: 8,
        signed: false,
        lsbFirst: true,
        columnMajor: false,
        isFloat: false,
        rows: 1,
        cols: Math.max(1, totalBytes),
      },
      scaling: IDENTITY_SCALING,
    });
  }

  return { title, description, baseOffset, categories, items };
}

export function serializeXDF(def: XDFDefinition): string {
  const lines: string[] = [
    '<!-- Written by MacTuner Web v4.0 -->',
    '<XDFFORMAT version="1.70">',
    '  <XDFHEADER>',
    `    <deftitle>${escapeXml(def.title)}</deftitle>`,
    `    <description>${escapeXml(def.description)}</description>`,
    `    <BASEOFFSET offset="${Math.abs(def.baseOffset)}" subtract="${def.baseOffset < 0 ? 1 : 0}" />`,
  ];
  for (const [idx, name] of Object.entries(def.categories)) {
    lines.push(`    <CATEGORY index="0x${Number(idx).toString(16).toUpperCase()}" name="${escapeXml(name)}" />`);
  }
  lines.push('  </XDFHEADER>');

  const typeFlags = (l: DataLayout) =>
    (l.signed ? 0x01 : 0) | (l.lsbFirst ? 0x02 : 0) | (l.columnMajor ? 0x04 : 0) | (l.isFloat ? 0x10000 : 0);

  for (const item of def.items) {
    if (item.itemKind.kind === 'table') {
      lines.push('  <XDFTABLE>');
      lines.push(`    <title>${escapeXml(item.title)}</title>`);
      if (item.description) lines.push(`    <description>${escapeXml(item.description)}</description>`);
      for (const cat of item.categories) {
        lines.push(`    <CATEGORYMEM index="0" category="${cat + 1}" />`);
      }
      const writeAxis = (id: 'x' | 'y', axis: Axis) => {
        lines.push(`    <XDFAXIS id="${id}">`);
        if (axis.source.kind === 'data') {
          const al = axis.source.layout;
          lines.push(
            `      <EMBEDDEDDATA mmedtypeflags="0x${typeFlags(al).toString(16)}" mmedaddress="0x${al.address.toString(16).toUpperCase()}" mmedelementsizebits="${al.bits}" mmedcolcount="${axis.count}" />`,
          );
        } else if (axis.source.kind === 'labels') {
          axis.source.labels.forEach((lbl, idx) => {
            lines.push(`      <LABEL index="${idx}" value="${escapeXml(lbl)}" />`);
          });
        }
        lines.push(`      <indexcount>${axis.count}</indexcount>`);
        lines.push(`      <units>${escapeXml(axis.scaling.units)}</units>`);
        lines.push(`      <decimalpl>${axis.scaling.decimals}</decimalpl>`);
        lines.push(`      <MATH equation="${escapeXml(axis.scaling.equation)}"><VAR id="X" /></MATH>`);
        lines.push('    </XDFAXIS>');
      };
      writeAxis('x', item.itemKind.x);
      writeAxis('y', item.itemKind.y);
      lines.push('    <XDFAXIS id="z">');
      lines.push(
        `      <EMBEDDEDDATA mmedtypeflags="0x${typeFlags(item.data).toString(16)}" mmedaddress="0x${item.data.address.toString(16).toUpperCase()}" mmedelementsizebits="${item.data.bits}" mmedrowcount="${item.data.rows}" mmedcolcount="${item.data.cols}" />`,
      );
      lines.push(`      <units>${escapeXml(item.scaling.units)}</units>`);
      lines.push(`      <decimalpl>${item.scaling.decimals}</decimalpl>`);
      lines.push(`      <outputtype>${item.scaling.output}</outputtype>`);
      lines.push(`      <MATH equation="${escapeXml(item.scaling.equation)}"><VAR id="X" /></MATH>`);
      lines.push('    </XDFAXIS>');
      lines.push('  </XDFTABLE>');
    } else if (item.itemKind.kind === 'constant') {
      lines.push('  <XDFCONSTANT>');
      lines.push(`    <title>${escapeXml(item.title)}</title>`);
      if (item.description) lines.push(`    <description>${escapeXml(item.description)}</description>`);
      for (const cat of item.categories) {
        lines.push(`    <CATEGORYMEM index="0" category="${cat + 1}" />`);
      }
      lines.push(
        `    <EMBEDDEDDATA mmedtypeflags="0x${typeFlags(item.data).toString(16)}" mmedaddress="0x${item.data.address.toString(16).toUpperCase()}" mmedelementsizebits="${item.data.bits}" />`,
      );
      lines.push(`    <units>${escapeXml(item.scaling.units)}</units>`);
      lines.push(`    <decimalpl>${item.scaling.decimals}</decimalpl>`);
      lines.push(`    <outputtype>${item.scaling.output}</outputtype>`);
      lines.push(`    <MATH equation="${escapeXml(item.scaling.equation)}"><VAR id="X" /></MATH>`);
      lines.push('  </XDFCONSTANT>');
    } else if (item.itemKind.kind === 'flag') {
      lines.push(item.itemKind.invert ? '  <XDFFLAG flags="0x1">' : '  <XDFFLAG>');
      lines.push(`    <title>${escapeXml(item.title)}</title>`);
      if (item.description) lines.push(`    <description>${escapeXml(item.description)}</description>`);
      lines.push(
        `    <EMBEDDEDDATA mmedtypeflags="0x${typeFlags(item.data).toString(16)}" mmedaddress="0x${item.data.address.toString(16).toUpperCase()}" mmedelementsizebits="${item.data.bits}" />`,
      );
      lines.push(`    <mask>0x${item.itemKind.mask.toString(16).toUpperCase()}</mask>`);
      lines.push('  </XDFFLAG>');
    } else if (item.itemKind.kind === 'patch') {
      const entries = item.patchEntries ?? item.itemKind.entries ?? [];
      lines.push('  <XDFPATCH>');
      lines.push(`    <title>${escapeXml(item.title)}</title>`);
      if (item.description) lines.push(`    <description>${escapeXml(item.description)}</description>`);
      for (const cat of item.categories) {
        lines.push(`    <CATEGORYMEM index="0" category="${cat + 1}" />`);
      }
      entries.forEach((entry, idx) => {
        const size = Math.max(entry.patchBytes.length, entry.baseBytes.length);
        const nameAttr = entry.name ? ` name="${escapeXml(entry.name)}"` : ` name="Entry ${idx + 1}"`;
        const baseAttr = entry.baseBytes.length > 0 ? ` basedata="${encodeHexBytes(entry.baseBytes)}"` : '';
        lines.push(
          `    <XDFPATCHENTRY${nameAttr} address="0x${entry.address.toString(16).toUpperCase()}" datasize="0x${size.toString(16).toUpperCase()}" patchdata="${encodeHexBytes(entry.patchBytes)}"${baseAttr} />`,
        );
      });
      lines.push('  </XDFPATCH>');
    }
  }

  lines.push('</XDFFORMAT>');
  return lines.join('\n');
}
