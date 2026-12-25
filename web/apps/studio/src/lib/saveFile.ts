/**
 * Single entry point for writing files out of the studio:
 * - Tauri desktop: native Save / Choose Folder dialog, written by the Rust side.
 * - Chromium browsers: File System Access API pickers.
 * - Other browsers: regular download.
 */
import { getInitialLocale, translate } from './i18n';

export interface OutputFile {
  name: string;
  data: Uint8Array | string;
  mime?: string;
}

interface WritableHandle {
  name: string;
  createWritable: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void> }>;
}

interface DirectoryHandle {
  getFileHandle: (name: string, opts?: { create?: boolean }) => Promise<WritableHandle>;
}

interface SaveWindow {
  __TAURI__?: {
    core?: {
      invoke: <T>(cmd: string, args?: unknown, options?: { headers: Record<string, string> }) => Promise<T>;
    };
  };
  showSaveFilePicker?: (opts: {
    suggestedName: string;
    types?: { accept: Record<string, string[]> }[];
  }) => Promise<WritableHandle>;
  showDirectoryPicker?: (opts: { mode: 'readwrite' }) => Promise<DirectoryHandle>;
}

const DEFAULT_MIME = 'application/octet-stream';

function toBlob(file: OutputFile): Blob {
  const part: BlobPart = typeof file.data === 'string' ? file.data : file.data.slice().buffer;
  return new Blob([part], { type: file.mime ?? DEFAULT_MIME });
}

function toBytes(file: OutputFile): Uint8Array {
  return typeof file.data === 'string' ? new TextEncoder().encode(file.data) : file.data;
}

/** Item titles and file names can contain characters that are illegal in file names. */
function safeName(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_') || 'MacTuner';
}

function browserDownload(file: OutputFile): void {
  const url = URL.createObjectURL(toBlob(file));
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function writeHandle(handle: WritableHandle, file: OutputFile): Promise<void> {
  const writable = await handle.createWritable();
  await writable.write(toBlob(file));
  await writable.close();
}

const isAbort = (err: unknown) => err instanceof DOMException && err.name === 'AbortError';

function reportFailure(name: string, err: unknown): null {
  const detail = err instanceof Error ? err.message : String(err);
  window.alert(translate(getInitialLocale(), 'Could not save "%@": %@', name, detail));
  return null;
}

/**
 * Asks where to save one file, then writes it. Resolves to the file name the
 * user chose, or null if nothing was saved (cancelled, or failed and already
 * reported to the user).
 */
export async function saveFile(
  data: Uint8Array | string,
  filename: string,
  mime = DEFAULT_MIME,
): Promise<string | null> {
  const file: OutputFile = { name: safeName(filename), data, mime };
  const w = window as unknown as SaveWindow;

  const invoke = w.__TAURI__?.core?.invoke;
  if (invoke) {
    try {
      return await invoke<string | null>('save_file', toBytes(file), {
        headers: { 'x-file-name': encodeURIComponent(file.name) },
      });
    } catch (err) {
      return reportFailure(file.name, err);
    }
  }

  if (w.showSaveFilePicker) {
    let handle: WritableHandle | undefined;
    try {
      const ext = /\.[a-z0-9]{1,15}$/i.exec(file.name)?.[0];
      handle = await w.showSaveFilePicker({
        suggestedName: file.name,
        ...(ext ? { types: [{ accept: { [mime.split(';')[0]]: [ext] } }] } : {}),
      });
    } catch (err) {
      if (isAbort(err)) return null;
      // Picker unavailable here (e.g. no user gesture, embedded frame): download instead.
    }
    if (handle) {
      try {
        await writeHandle(handle, file);
        return handle.name;
      } catch (err) {
        return reportFailure(file.name, err);
      }
    }
  }

  browserDownload(file);
  return file.name;
}

/** First "name", "name (1)", ... that does not exist in the directory yet. */
async function createUnique(dir: DirectoryHandle, name: string): Promise<WritableHandle> {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let n = 0; ; n++) {
    const candidate = n === 0 ? name : `${stem} (${n})${ext}`;
    try {
      await dir.getFileHandle(candidate);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotFoundError') {
        return dir.getFileHandle(candidate, { create: true });
      }
      if (!(err instanceof DOMException && err.name === 'TypeMismatchError')) throw err;
    }
  }
}

/**
 * Asks for one folder and writes every file into it. Existing files are never
 * overwritten; a numeric suffix is added instead. Resolves to false if the user
 * cancelled, or if a write failed (already reported to the user).
 */
export async function saveFilesToFolder(files: OutputFile[]): Promise<boolean> {
  const safe = files.map((f) => ({ ...f, name: safeName(f.name) }));
  const w = window as unknown as SaveWindow;

  const invoke = w.__TAURI__?.core?.invoke;
  if (invoke) {
    let current = '';
    try {
      if (!(await invoke<boolean>('pick_output_folder'))) return false;
      for (const f of safe) {
        current = f.name;
        await invoke('write_to_output_folder', toBytes(f), {
          headers: { 'x-file-name': encodeURIComponent(f.name) },
        });
      }
      return true;
    } catch (err) {
      reportFailure(current, err);
      return false;
    }
  }

  if (w.showDirectoryPicker) {
    let dir: DirectoryHandle | undefined;
    try {
      dir = await w.showDirectoryPicker({ mode: 'readwrite' });
    } catch (err) {
      if (isAbort(err)) return false;
    }
    if (dir) {
      let current = '';
      try {
        for (const f of safe) {
          current = f.name;
          await writeHandle(await createUnique(dir, f.name), f);
        }
        return true;
      } catch (err) {
        reportFailure(current, err);
        return false;
      }
    }
  }

  for (const [i, f] of safe.entries()) {
    // Browsers drop downloads that are fired back to back.
    if (i > 0) await new Promise((r) => window.setTimeout(r, 150));
    browserDownload(f);
  }
  return true;
}
