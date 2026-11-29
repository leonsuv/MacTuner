import {
  createScaling,
  type Axis,
  type DataLayout,
  type OutputType,
  type Scaling,
  type XDFDefinition,
  type XDFItem,
  type XDFItemKind,
  type XdfPatchEntry,
} from './types';

export interface ProjectMarker {
  id: string;
  address: number;
  label: string;
  note?: string;
  color?: string;
}

export interface SerializedProjectSnapshot {
  id: string;
  name: string;
  createdAt: number;
  changedBytes: number;
  bytesBase64: string;
  note?: string;
}

export interface ProjectSnapshot {
  id: string;
  name: string;
  createdAt: number;
  changedBytes: number;
  bytes: Uint8Array;
  note?: string;
}

export interface ProjectSafeRange {
  min?: number;
  max?: number;
}

export interface ProjectHistoryEntry {
  id: string;
  label: string;
  timestamp: number;
  changedBytes?: number;
  itemId?: number;
  note?: string;
}

export interface SerializedProjectOpenBin {
  id: string;
  name: string;
  bytesBase64: string;
  isActive?: boolean;
}

export interface ProjectOpenBin {
  id: string;
  name: string;
  bytes: Uint8Array;
  isActive?: boolean;
}

export interface MacTunerProject {
  version: 1;
  savedAt: string;
  binName: string;
  binBase64: string;
  compareName?: string;
  compareBase64?: string;
  xdfName?: string;
  xdf?: XDFDefinition | null;
  markers?: ProjectMarker[];
  lockedItemIds?: number[];
  selectedProfileId?: string;
  snapshots?: SerializedProjectSnapshot[];
  favorites?: number[];
  safeRanges?: Record<number, ProjectSafeRange>;
  mapNotes?: Record<number, string>;
  historyEntries?: ProjectHistoryEntry[];
  openBins?: SerializedProjectOpenBin[];
  dismissedCandidateKeys?: string[];
}

const MAX_PROJECT_BIN_BYTES = 64 * 1024 * 1024;
const MAX_PROJECT_SNAPSHOTS = 50;
const MAX_PROJECT_OPEN_BINS = 50;
const MAX_PROJECT_DIM = 1024;
const MAX_PROJECT_MARKERS = 1024;
const MAX_PROJECT_HISTORY = 1000;
const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Parses JSON while stripping prototype-pollution keys (`__proto__`, `constructor`, `prototype`).
 */
export function safeJsonParse<T = unknown>(jsonText: string): T {
  return JSON.parse(jsonText, (key, value) =>
    FORBIDDEN_JSON_KEYS.has(key) ? undefined : value,
  ) as T;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToUint8(b64: string, maxBytes: number = MAX_PROJECT_BIN_BYTES): Uint8Array {
  const maxB64Len = Math.ceil((maxBytes * 4) / 3) + 4;
  if (b64.length > maxB64Len) {
    throw new Error(`Binary payload exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB)`);
  }
  const binary = atob(b64);
  if (binary.length > maxBytes) {
    throw new Error(`Decoded binary payload exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB)`);
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function sanitizeBits(raw: unknown): number {
  return raw === 8 || raw === 16 || raw === 32 || raw === 64 ? raw : 8;
}

function sanitizeDataLayout(raw: unknown): DataLayout | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  if (typeof d.address !== 'number' || !Number.isFinite(d.address) || d.address < 0) {
    return null;
  }
  const rows = Math.min(MAX_PROJECT_DIM, Math.max(1, Math.floor(Number(d.rows) || 1)));
  const cols = Math.min(MAX_PROJECT_DIM, Math.max(1, Math.floor(Number(d.cols) || 1)));
  return {
    address: Math.floor(d.address),
    bits: sanitizeBits(d.bits),
    signed: Boolean(d.signed),
    lsbFirst: Boolean(d.lsbFirst),
    columnMajor: Boolean(d.columnMajor),
    isFloat: Boolean(d.isFloat),
    rows,
    cols,
  };
}

function sanitizeScaling(raw: unknown): Scaling {
  if (!raw || typeof raw !== 'object') return createScaling();
  const s = raw as Record<string, unknown>;
  const equation = typeof s.equation === 'string' && s.equation.length <= 256 ? s.equation : 'X';
  const units = typeof s.units === 'string' ? s.units : '';
  const decimals =
    typeof s.decimals === 'number' && Number.isFinite(s.decimals)
      ? Math.min(12, Math.max(0, Math.floor(s.decimals)))
      : 0;
  const output: OutputType =
    s.output === 2 || s.output === 3 || s.output === 4 ? s.output : 1;
  return createScaling(equation, units, decimals, output);
}

function sanitizeAxis(raw: unknown, fallbackCount: number): Axis {
  const safeFallback = Math.min(MAX_PROJECT_DIM, Math.max(1, Math.floor(fallbackCount) || 1));
  if (!raw || typeof raw !== 'object') {
    return { source: { kind: 'none' }, count: safeFallback, scaling: createScaling() };
  }
  const a = raw as Record<string, unknown>;
  const count = Math.min(
    MAX_PROJECT_DIM,
    Math.max(1, Math.floor(Number(a.count) || safeFallback)),
  );
  const scaling = sanitizeScaling(a.scaling);
  const src = a.source as Record<string, unknown> | undefined;
  if (src && typeof src === 'object') {
    if (src.kind === 'data') {
      const layout = sanitizeDataLayout(src.layout);
      if (layout) {
        return {
          source: { kind: 'data', layout: { ...layout, rows: 1, cols: count } },
          count,
          scaling,
        };
      }
    } else if (src.kind === 'labels' && Array.isArray(src.labels)) {
      const labels = src.labels
        .slice(0, MAX_PROJECT_DIM)
        .map((l) => (typeof l === 'string' ? l : String(l ?? '')));
      return { source: { kind: 'labels', labels }, count, scaling };
    }
  }
  return { source: { kind: 'none' }, count, scaling };
}

function sanitizeByteArray(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  for (const b of raw.slice(0, 65536)) {
    if (typeof b === 'number' && Number.isInteger(b) && b >= 0 && b <= 255) {
      out.push(b);
    }
  }
  return out;
}

function sanitizePatchEntries(raw: unknown): XdfPatchEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: XdfPatchEntry[] = [];
  for (const entry of raw.slice(0, 4096)) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    if (typeof e.address !== 'number' || !Number.isFinite(e.address) || e.address < 0) continue;
    out.push({
      address: Math.floor(e.address),
      patchBytes: sanitizeByteArray(e.patchBytes),
      baseBytes: sanitizeByteArray(e.baseBytes),
      ...(typeof e.name === 'string' ? { name: e.name } : {}),
    });
  }
  return out;
}

function sanitizeItemKind(raw: unknown, rows: number, cols: number): XDFItemKind {
  if (raw && typeof raw === 'object') {
    const k = raw as Record<string, unknown>;
    if (k.kind === 'table') {
      return {
        kind: 'table',
        x: sanitizeAxis(k.x, cols),
        y: sanitizeAxis(k.y, rows),
      };
    }
    if (k.kind === 'constant') {
      return { kind: 'constant' };
    }
    if (k.kind === 'flag') {
      return {
        kind: 'flag',
        mask: typeof k.mask === 'number' && Number.isFinite(k.mask) ? Math.floor(k.mask) : 1,
        invert: Boolean(k.invert),
      };
    }
    if (k.kind === 'patch') {
      return {
        kind: 'patch',
        ...(Array.isArray(k.entries) ? { entries: sanitizePatchEntries(k.entries) } : {}),
      };
    }
  }
  if (rows > 1 || cols > 1) {
    return {
      kind: 'table',
      x: sanitizeAxis(null, cols),
      y: sanitizeAxis(null, rows),
    };
  }
  return { kind: 'constant' };
}

function sanitizeXdf(rawXdf: unknown): XDFDefinition | null {
  if (!rawXdf || typeof rawXdf !== 'object') return null;
  const x = rawXdf as Partial<XDFDefinition>;
  if (!Array.isArray(x.items)) return null;
  const cleanCategories: Record<number, string> = {};
  if (x.categories && typeof x.categories === 'object') {
    for (const [k, v] of Object.entries(x.categories)) {
      const id = Number(k);
      if (Number.isInteger(id) && id >= 0 && typeof v === 'string') {
        cleanCategories[id] = v;
      }
    }
  }
  const cleanItems: XDFItem[] = [];
  for (const rawItem of x.items as unknown[]) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const it = rawItem as Record<string, unknown>;
    if (typeof it.id !== 'number' || !Number.isInteger(it.id) || typeof it.title !== 'string') {
      continue;
    }
    const data = sanitizeDataLayout(it.data);
    if (!data) continue;
    const categories = Array.isArray(it.categories)
      ? it.categories.filter((c): c is number => typeof c === 'number' && Number.isInteger(c) && c >= 0)
      : [];
    const itemKind = sanitizeItemKind(it.itemKind, data.rows, data.cols);
    const scaling = sanitizeScaling(it.scaling);
    let safeRange: { min?: number; max?: number } | undefined;
    if (it.safeRange && typeof it.safeRange === 'object' && !Array.isArray(it.safeRange)) {
      const sr = it.safeRange as Record<string, unknown>;
      const cleanedSr: { min?: number; max?: number } = {};
      if (typeof sr.min === 'number' && Number.isFinite(sr.min)) cleanedSr.min = sr.min;
      if (typeof sr.max === 'number' && Number.isFinite(sr.max)) cleanedSr.max = sr.max;
      if (cleanedSr.min !== undefined || cleanedSr.max !== undefined) safeRange = cleanedSr;
    }
    cleanItems.push({
      id: it.id,
      title: it.title,
      description: typeof it.description === 'string' ? it.description : '',
      categories,
      itemKind,
      data,
      scaling,
      ...(Array.isArray(it.patchEntries) ? { patchEntries: sanitizePatchEntries(it.patchEntries) } : {}),
      ...(safeRange !== undefined ? { safeRange } : {}),
      ...(typeof it.alignConfidence === 'number' && Number.isFinite(it.alignConfidence)
        ? { alignConfidence: it.alignConfidence }
        : {}),
    });
  }
  return {
    title: typeof x.title === 'string' ? x.title : 'XDF Definition',
    description: typeof x.description === 'string' ? x.description : '',
    baseOffset: typeof x.baseOffset === 'number' && Number.isFinite(x.baseOffset) ? x.baseOffset : 0,
    categories: cleanCategories,
    items: cleanItems,
  };
}

export interface ProjectPayload {
  binName: string;
  bin: Uint8Array;
  compareName?: string;
  compareBin?: Uint8Array | null;
  xdfName?: string;
  xdf?: XDFDefinition | null;
  markers?: ProjectMarker[];
  lockedItemIds?: number[];
  selectedProfileId?: string;
  snapshots?: ProjectSnapshot[];
  favorites?: number[];
  safeRanges?: Record<number, ProjectSafeRange>;
  mapNotes?: Record<number, string>;
  historyEntries?: ProjectHistoryEntry[];
  openBins?: ProjectOpenBin[];
  dismissedCandidateKeys?: string[];
}

/**
 * Serializes the entire MacTuner workspace into a portable `.mtproj` JSON archive.
 */
export function serializeProject(payload: ProjectPayload): string {
  const doc: MacTunerProject = {
    version: 1,
    savedAt: new Date().toISOString(),
    binName: payload.binName,
    binBase64: uint8ToBase64(payload.bin),
    compareName: payload.compareBin ? payload.compareName : undefined,
    compareBase64: payload.compareBin ? uint8ToBase64(payload.compareBin) : undefined,
    xdfName: payload.xdf ? payload.xdfName : undefined,
    xdf: payload.xdf ?? null,
    markers: payload.markers ?? [],
    lockedItemIds: payload.lockedItemIds ?? [],
    selectedProfileId: payload.selectedProfileId,
    ...(payload.snapshots !== undefined
      ? {
          snapshots: payload.snapshots.map((s) => ({
            id: s.id,
            name: s.name,
            createdAt: s.createdAt,
            changedBytes: s.changedBytes,
            bytesBase64: uint8ToBase64(s.bytes),
            ...(s.note !== undefined ? { note: s.note } : {}),
          })),
        }
      : {}),
    ...(payload.favorites !== undefined ? { favorites: [...payload.favorites] } : {}),
    ...(payload.safeRanges !== undefined ? { safeRanges: { ...payload.safeRanges } } : {}),
    ...(payload.mapNotes !== undefined ? { mapNotes: { ...payload.mapNotes } } : {}),
    ...(payload.historyEntries !== undefined ? { historyEntries: [...payload.historyEntries] } : {}),
    ...(payload.openBins !== undefined
      ? {
          openBins: payload.openBins.map((b) => ({
            id: b.id,
            name: b.name,
            bytesBase64: uint8ToBase64(b.bytes),
            ...(b.isActive !== undefined ? { isActive: b.isActive } : {}),
          })),
        }
      : {}),
    ...(payload.dismissedCandidateKeys !== undefined
      ? { dismissedCandidateKeys: [...payload.dismissedCandidateKeys] }
      : {}),
  };
  return JSON.stringify(doc, null, 2);
}

/**
 * Parses a `.mtproj` workspace archive back into live binary arrays and definitions.
 */
export function parseProject(jsonText: string): ProjectPayload {
  const raw = safeJsonParse<Partial<MacTunerProject>>(jsonText);
  if (!raw || typeof raw !== 'object' || typeof raw.binBase64 !== 'string' || typeof raw.binName !== 'string' || !raw.binName) {
    throw new Error('Invalid .mtproj file: missing binary payload');
  }

  let safeRanges: Record<number, ProjectSafeRange> | undefined;
  if (raw.safeRanges && typeof raw.safeRanges === 'object' && !Array.isArray(raw.safeRanges)) {
    const cleaned: Record<number, ProjectSafeRange> = {};
    for (const [k, v] of Object.entries(raw.safeRanges)) {
      const id = Number(k);
      if (!Number.isInteger(id) || !v || typeof v !== 'object') continue;
      const entry: ProjectSafeRange = {};
      if (typeof v.min === 'number' && Number.isFinite(v.min)) entry.min = v.min;
      if (typeof v.max === 'number' && Number.isFinite(v.max)) entry.max = v.max;
      if (entry.min !== undefined || entry.max !== undefined) cleaned[id] = entry;
    }
    safeRanges = cleaned;
  }

  let mapNotes: Record<number, string> | undefined;
  if (raw.mapNotes && typeof raw.mapNotes === 'object' && !Array.isArray(raw.mapNotes)) {
    const cleaned: Record<number, string> = {};
    for (const [k, v] of Object.entries(raw.mapNotes)) {
      const id = Number(k);
      if (Number.isInteger(id) && typeof v === 'string') {
        cleaned[id] = v;
      }
    }
    mapNotes = cleaned;
  }

  return {
    binName: raw.binName,
    bin: base64ToUint8(raw.binBase64),
    compareName: typeof raw.compareName === 'string' ? raw.compareName : undefined,
    compareBin: typeof raw.compareBase64 === 'string' && raw.compareBase64 ? base64ToUint8(raw.compareBase64) : null,
    xdfName: typeof raw.xdfName === 'string' ? raw.xdfName : undefined,
    xdf: sanitizeXdf(raw.xdf),
    markers: Array.isArray(raw.markers)
      ? raw.markers
          .slice(0, MAX_PROJECT_MARKERS)
          .filter(
            (m): m is ProjectMarker =>
              Boolean(m) &&
              typeof m === 'object' &&
              typeof m.id === 'string' &&
              typeof m.label === 'string' &&
              typeof m.address === 'number' &&
              Number.isFinite(m.address) &&
              m.address >= 0,
          )
          .map((m) => ({
            id: m.id,
            address: m.address,
            label: m.label,
            ...(typeof m.note === 'string' ? { note: m.note } : {}),
            ...(typeof m.color === 'string' ? { color: m.color } : {}),
          }))
      : [],
    lockedItemIds: Array.isArray(raw.lockedItemIds)
      ? raw.lockedItemIds.filter((id): id is number => typeof id === 'number' && Number.isInteger(id))
      : [],
    selectedProfileId: typeof raw.selectedProfileId === 'string' ? raw.selectedProfileId : undefined,
    ...(Array.isArray(raw.snapshots)
      ? {
          snapshots: raw.snapshots
            .slice(0, MAX_PROJECT_SNAPSHOTS)
            .filter(
              (s) =>
                s &&
                typeof s === 'object' &&
                typeof s.id === 'string' &&
                typeof s.name === 'string' &&
                typeof s.bytesBase64 === 'string',
            )
            .map((s) => ({
              id: s.id,
              name: s.name,
              createdAt: typeof s.createdAt === 'number' && Number.isFinite(s.createdAt) ? s.createdAt : 0,
              changedBytes: typeof s.changedBytes === 'number' && Number.isFinite(s.changedBytes) ? s.changedBytes : 0,
              bytes: base64ToUint8(s.bytesBase64),
              ...(typeof s.note === 'string' ? { note: s.note } : {}),
            })),
        }
      : {}),
    ...(Array.isArray(raw.favorites)
      ? { favorites: raw.favorites.filter((id): id is number => typeof id === 'number' && Number.isInteger(id)) }
      : {}),
    ...(safeRanges !== undefined ? { safeRanges } : {}),
    ...(mapNotes !== undefined ? { mapNotes } : {}),
    ...(Array.isArray(raw.historyEntries)
      ? {
          historyEntries: raw.historyEntries
            .slice(0, MAX_PROJECT_HISTORY)
            .filter(
              (h): h is ProjectHistoryEntry =>
                Boolean(h) &&
                typeof h === 'object' &&
                typeof h.id === 'string' &&
                typeof h.label === 'string' &&
                typeof h.timestamp === 'number' &&
                Number.isFinite(h.timestamp),
            )
            .map((h) => ({
              id: h.id,
              label: h.label,
              timestamp: h.timestamp,
              ...(typeof h.changedBytes === 'number' && Number.isFinite(h.changedBytes)
                ? { changedBytes: h.changedBytes }
                : {}),
              ...(typeof h.itemId === 'number' && Number.isFinite(h.itemId)
                ? { itemId: h.itemId }
                : {}),
              ...(typeof h.note === 'string' ? { note: h.note } : {}),
            })),
        }
      : {}),
    ...(Array.isArray(raw.openBins)
      ? {
          openBins: raw.openBins
            .slice(0, MAX_PROJECT_OPEN_BINS)
            .filter(
              (b) =>
                b &&
                typeof b === 'object' &&
                typeof b.id === 'string' &&
                typeof b.name === 'string' &&
                typeof b.bytesBase64 === 'string',
            )
            .map((b) => ({
              id: b.id,
              name: b.name,
              bytes: base64ToUint8(b.bytesBase64),
              ...(typeof b.isActive === 'boolean' ? { isActive: b.isActive } : {}),
            })),
        }
      : {}),
    ...(Array.isArray(raw.dismissedCandidateKeys)
      ? {
          dismissedCandidateKeys: raw.dismissedCandidateKeys.filter(
            (k): k is string => typeof k === 'string',
          ),
        }
      : {}),
  };
}
