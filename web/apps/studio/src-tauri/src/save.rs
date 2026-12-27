//! Native save dialogs. The webview only supplies bytes and a suggested name;
//! the destination always comes from a dialog the user answered.

use std::fs::OpenOptions;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::ipc::{InvokeBody, Request};
use tauri::{Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

/// Folder most recently chosen through `pick_output_folder`.
#[derive(Default)]
pub struct OutputFolder(Mutex<Option<PathBuf>>);

fn percent_decode(s: &str) -> Option<String> {
    let mut out = Vec::with_capacity(s.len());
    let mut bytes = s.bytes();
    while let Some(b) = bytes.next() {
        if b == b'%' {
            let hi = (bytes.next()? as char).to_digit(16)?;
            let lo = (bytes.next()? as char).to_digit(16)?;
            out.push((hi * 16 + lo) as u8);
        } else {
            out.push(b);
        }
    }
    String::from_utf8(out).ok()
}

/// Decodes the suggested name and strips any directory part.
fn file_name(encoded: &str) -> Option<String> {
    let decoded = percent_decode(encoded)?;
    Some(Path::new(&decoded).file_name()?.to_str()?.to_owned())
}

fn parse(request: &Request<'_>) -> Result<(String, Vec<u8>), String> {
    let name = request
        .headers()
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .and_then(file_name)
        .ok_or("invalid file name")?;
    let bytes = match request.body() {
        InvokeBody::Raw(bytes) => bytes.clone(),
        // Used when the webview falls back to the postMessage IPC transport.
        InvokeBody::Json(value) => {
            serde_json::from_value(value.clone()).map_err(|e| e.to_string())?
        }
    };
    Ok((name, bytes))
}

/// Writes without ever replacing an existing file: "a.bin", "a (1).bin", ...
fn write_unique(dir: &Path, name: &str, bytes: &[u8]) -> std::io::Result<()> {
    let path = Path::new(name);
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let ext = path
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    let mut n = 0;
    loop {
        let candidate = if n == 0 {
            name.to_owned()
        } else {
            format!("{stem} ({n}){ext}")
        };
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(dir.join(candidate))
        {
            Ok(mut file) => return file.write_all(bytes),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => n += 1,
            Err(e) => return Err(e),
        }
    }
}

/// Returns the chosen file name, or `None` if the user cancelled.
#[tauri::command]
pub async fn save_file(
    window: WebviewWindow,
    request: Request<'_>,
) -> Result<Option<String>, String> {
    let (name, bytes) = parse(&request)?;
    let mut dialog = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_file_name(&name);
    if let Some(ext) = Path::new(&name).extension().and_then(|e| e.to_str()) {
        dialog = dialog.add_filter(ext.to_uppercase(), &[ext]);
    }
    let Some(chosen) = dialog.blocking_save_file() else {
        return Ok(None);
    };
    let path = chosen.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    if path.extension().is_some_and(|e| e == "mtproj") {
        crate::open::add_recent(window.app_handle(), &path);
    }
    Ok(Some(
        path.file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or(name),
    ))
}

/// Returns false if the user cancelled.
#[tauri::command]
pub async fn pick_output_folder(
    window: WebviewWindow,
    folder: State<'_, OutputFolder>,
) -> Result<bool, String> {
    let Some(chosen) = window
        .dialog()
        .file()
        .set_parent(&window)
        .blocking_pick_folder()
    else {
        return Ok(false);
    };
    let path = chosen.into_path().map_err(|e| e.to_string())?;
    *folder.0.lock().map_err(|e| e.to_string())? = Some(path);
    Ok(true)
}

#[tauri::command]
pub async fn write_to_output_folder(
    folder: State<'_, OutputFolder>,
    request: Request<'_>,
) -> Result<(), String> {
    let (name, bytes) = parse(&request)?;
    let dir = folder
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .clone()
        .ok_or("no folder selected")?;
    write_unique(&dir, &name, &bytes).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_names_and_strips_directories() {
        assert_eq!(file_name("a%20b.bin").as_deref(), Some("a b.bin"));
        assert_eq!(file_name("%C3%BC.bin").as_deref(), Some("ü.bin"));
        assert_eq!(file_name("..%2F..%2Fetc%2Fx.bin").as_deref(), Some("x.bin"));
        assert_eq!(file_name(".."), None);
        assert_eq!(file_name("%zz"), None);
    }

    #[test]
    fn never_overwrites_in_folder() {
        let dir = std::env::temp_dir().join(format!("mactuner-save-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        write_unique(&dir, "a.bin", b"one").unwrap();
        write_unique(&dir, "a.bin", b"two").unwrap();
        assert_eq!(std::fs::read(dir.join("a.bin")).unwrap(), b"one");
        assert_eq!(std::fs::read(dir.join("a (1).bin")).unwrap(), b"two");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
