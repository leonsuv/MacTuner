/**
 * Opening files on the desktop: the Rust side shows the native dialog, reads the
 * file and keeps the "Open Recent" list. Browsers use a file input instead.
 */
export interface RecentFile {
  path: string;
  label: string;
}

interface OpenWindow {
  __TAURI__?: {
    core?: { invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> };
    event?: {
      listen: <T>(event: string, cb: (ev: { payload: T }) => void) => Promise<() => void>;
    };
  };
}

const tauri = () => (window as unknown as OpenWindow).__TAURI__;

export const hasNativeOpen = (): boolean => Boolean(tauri()?.core?.invoke);

/** Paths the user chose; empty if cancelled. */
export async function pickFiles(compare: boolean): Promise<string[]> {
  return (await tauri()?.core?.invoke<string[]>('pick_files', { compare })) ?? [];
}

export const baseName = (path: string): string => path.split(/[\\/]/).pop() || path;

export async function readFile(path: string): Promise<File> {
  const invoke = tauri()?.core?.invoke;
  if (!invoke) throw new Error('not available in the browser');
  return new File([await invoke<ArrayBuffer>('read_file', { path })], baseName(path));
}

/** Reports the recent list now and after every change. Returns an unsubscribe function. */
export function watchRecentFiles(onChange: (files: RecentFile[]) => void): () => void {
  const api = tauri();
  if (!api?.core?.invoke || !api.event?.listen) return () => {};
  let active = true;
  const report = (files: RecentFile[]) => {
    if (active) onChange(files);
  };
  const unlisten = api.event.listen<RecentFile[]>('mactuner-recent-files', (ev) => report(ev.payload));
  void api.core.invoke<RecentFile[]>('recent_files').then(report);
  return () => {
    active = false;
    void unlisten.then((fn) => fn());
  };
}

const DEMO_KEY = 'mactuner.loadDemoAtStartup';

export function getLoadDemoAtStartup(): boolean {
  try {
    return localStorage.getItem(DEMO_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function saveLoadDemoAtStartup(enabled: boolean): void {
  try {
    localStorage.setItem(DEMO_KEY, String(enabled));
  } catch {
    // ignore storage errors
  }
}

/** Mirrors the setting in the native menu's check mark. */
export function showDemoAtStartupInMenu(enabled: boolean): void {
  void tauri()?.core?.invoke('show_demo_at_startup', { enabled }).catch(() => {});
}

/** Syncs whether the workspace has unsaved edits so native Close/Quit intercepts before losing work. */
export function setNativeUnsavedChanges(dirty: boolean): void {
  void tauri()?.core?.invoke('set_unsaved_changes', { dirty }).catch(() => {});
}

/** Explicitly exits the native desktop app after the user saved or discarded unsaved changes. */
export function confirmNativeAppExit(): void {
  void tauri()?.core?.invoke('confirm_app_exit').catch(() => {});
}

/** Subscribes to native window close / app quit interception when unsaved changes exist. */
export function watchCloseRequested(onRequested: () => void): () => void {
  const api = tauri();
  if (!api?.event?.listen) return () => {};
  let active = true;
  const unlisten = api.event.listen<void>('mactuner-close-requested', () => {
    if (active) onRequested();
  });
  return () => {
    active = false;
    void unlisten.then((fn) => fn());
  };
}
