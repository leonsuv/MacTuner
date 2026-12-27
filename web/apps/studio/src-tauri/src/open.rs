//! Native open dialog and the "Open Recent" list. The webview can only read
//! files the user picked in the dialog or that are on the recent list.

use std::collections::HashSet;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::ipc::Response;
use tauri::menu::{CheckMenuItem, MenuItemBuilder, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow, Wry};
use tauri_plugin_dialog::DialogExt;

pub const RECENT_PREFIX: &str = "open-recent:";
pub const CLEAR_RECENT: &str = "clear-recent";

const MAX_RECENT: usize = 10;
/// Largest limit the studio applies to any file type (projects).
const MAX_FILE_BYTES: u64 = 128 * 1024 * 1024;

const BIN_EXTENSIONS: &[&str] = &[
    "bin", "ori", "mod", "hex", "ihex", "ihx", "s19", "s28", "s37", "srec", "mot",
];
const OTHER_EXTENSIONS: &[&str] = &["xdf", "xml", "a2l", "csv", "ols", "kp", "mtproj"];

/// Menu items that change while the app runs.
pub struct MenuHandles {
    pub recent: Submenu<Wry>,
    pub demo_at_startup: CheckMenuItem<Wry>,
}

#[derive(Default)]
pub struct OpenFiles {
    /// Most recent first.
    recent: Mutex<Vec<PathBuf>>,
    /// Files picked in the open dialog during this session.
    picked: Mutex<HashSet<PathBuf>>,
}

#[derive(Clone, Serialize)]
pub struct RecentFile {
    path: String,
    label: String,
}

fn push_recent(list: &mut Vec<PathBuf>, path: &Path) {
    list.retain(|p| p != path);
    list.insert(0, path.to_owned());
    list.truncate(MAX_RECENT);
}

/// File names, with the folder added where two entries share a name.
fn labels(list: &[PathBuf]) -> Vec<RecentFile> {
    let name = |p: &Path| {
        p.file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned()
    };
    list.iter()
        .map(|p| {
            let own = name(p);
            let shared = list.iter().filter(|other| name(other) == own).count() > 1;
            let label = match p.parent() {
                Some(dir) if shared => format!("{own} — {}", dir.display()),
                _ => own,
            };
            RecentFile {
                path: p.to_string_lossy().into_owned(),
                label,
            }
        })
        .collect()
}

fn store_path(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_config_dir().ok()?.join("recent-files.json"))
}

/// Losing the list is harmless, so storage problems are not reported.
fn store(app: &AppHandle, list: &[PathBuf]) {
    let Some(file) = store_path(app) else { return };
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(json) = serde_json::to_vec(list) {
        let _ = std::fs::write(file, json);
    }
}

fn rebuild_menu(app: &AppHandle, files: &[RecentFile]) -> tauri::Result<()> {
    let menu = &app.state::<MenuHandles>().recent;
    while menu.remove_at(0)?.is_some() {}
    for f in files {
        // "&" marks a keyboard mnemonic in menu text unless doubled.
        let item = MenuItemBuilder::with_id(
            format!("{RECENT_PREFIX}{}", f.path),
            f.label.replace('&', "&&"),
        )
        .build(app)?;
        menu.append(&item)?;
    }
    if !files.is_empty() {
        menu.append(&PredefinedMenuItem::separator(app)?)?;
    }
    menu.append(
        &MenuItemBuilder::with_id(CLEAR_RECENT, "Clear Menu")
            .enabled(!files.is_empty())
            .build(app)?,
    )
}

fn update_recent(app: &AppHandle, change: impl FnOnce(&mut Vec<PathBuf>)) {
    let files = {
        let state = app.state::<OpenFiles>();
        let Ok(mut list) = state.recent.lock() else {
            return;
        };
        change(&mut list);
        store(app, &list);
        labels(&list)
    };
    let _ = rebuild_menu(app, &files);
    let _ = app.emit("mactuner-recent-files", files);
}

pub fn add_recent(app: &AppHandle, path: &Path) {
    update_recent(app, |list| push_recent(list, path));
}

pub fn clear_recent(app: &AppHandle) {
    update_recent(app, Vec::clear);
}

/// Restores the saved list. Call once the menu handles are managed.
pub fn load_recent(app: &AppHandle) {
    let saved = store_path(app)
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|json| serde_json::from_slice::<Vec<PathBuf>>(&json).ok())
        .unwrap_or_default();
    update_recent(app, |list| {
        *list = saved;
        list.truncate(MAX_RECENT);
    });
}

#[tauri::command]
pub fn recent_files(files: State<'_, OpenFiles>) -> Vec<RecentFile> {
    files.recent.lock().map(|l| labels(&l)).unwrap_or_default()
}

/// Returns the chosen paths, or an empty list if the user cancelled.
#[tauri::command]
pub async fn pick_files(
    window: WebviewWindow,
    files: State<'_, OpenFiles>,
    compare: bool,
) -> Result<Vec<String>, String> {
    let dialog = window.dialog().file().set_parent(&window);
    let chosen = if compare {
        dialog
            .add_filter("BIN", BIN_EXTENSIONS)
            .blocking_pick_file()
            .map(|f| vec![f])
    } else {
        dialog
            .add_filter("MacTuner", &[BIN_EXTENSIONS, OTHER_EXTENSIONS].concat())
            .blocking_pick_files()
    };
    let mut paths = Vec::new();
    for file in chosen.unwrap_or_default() {
        let path = file.into_path().map_err(|e| e.to_string())?;
        paths.push(path.to_str().ok_or("unsupported file name")?.to_owned());
        files.picked.lock().map_err(|e| e.to_string())?.insert(path);
    }
    Ok(paths)
}

/// Reads a picked or recent file and moves it to the top of the recent list.
#[tauri::command]
pub async fn read_file(
    app: AppHandle,
    files: State<'_, OpenFiles>,
    path: PathBuf,
) -> Result<Response, String> {
    let allowed = files
        .picked
        .lock()
        .map_err(|e| e.to_string())?
        .contains(&path)
        || files
            .recent
            .lock()
            .map_err(|e| e.to_string())?
            .contains(&path);
    if !allowed {
        return Err("file was not opened by the user".into());
    }
    let read = std::fs::metadata(&path).and_then(|meta| {
        if meta.len() > MAX_FILE_BYTES {
            return Err(std::io::Error::other("file exceeds 128 MB limit"));
        }
        std::fs::read(&path)
    });
    match read {
        Ok(bytes) => {
            add_recent(&app, &path);
            Ok(Response::new(bytes))
        }
        Err(e) => {
            if e.kind() == ErrorKind::NotFound {
                update_recent(&app, |list| list.retain(|p| p != &path));
            }
            Err(e.to_string())
        }
    }
}

/// The setting itself lives in the webview; this only mirrors it in the menu.
#[tauri::command]
pub fn show_demo_at_startup(menu: State<'_, MenuHandles>, enabled: bool) -> Result<(), String> {
    menu.demo_at_startup
        .set_checked(enabled)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn newest_first_without_duplicates_and_capped() {
        let mut list = Vec::new();
        for n in 0..12 {
            push_recent(&mut list, Path::new(&format!("/a/{n}.bin")));
        }
        assert_eq!(list.len(), MAX_RECENT);
        push_recent(&mut list, Path::new("/a/5.bin"));
        assert_eq!(list.len(), MAX_RECENT);
        assert_eq!(list[0], Path::new("/a/5.bin"));
        assert_eq!(list[1], Path::new("/a/11.bin"));
    }

    #[test]
    fn folder_shown_only_for_shared_names() {
        let list = ["/a/x.bin", "/b/x.bin", "/a/y.xdf"].map(PathBuf::from);
        let got: Vec<_> = labels(&list).into_iter().map(|f| f.label).collect();
        assert_eq!(got, ["x.bin — /a", "x.bin — /b", "y.xdf"]);
    }
}
