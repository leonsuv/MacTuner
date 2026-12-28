use std::sync::atomic::{AtomicBool, Ordering};
use tauri::menu::{CheckMenuItemBuilder, MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WindowEvent};

mod open;
mod save;

#[derive(Default)]
struct UnsavedState {
    dirty: AtomicBool,
    allow_exit: AtomicBool,
}

#[tauri::command]
fn set_unsaved_changes(state: State<'_, UnsavedState>, dirty: bool) {
    state.dirty.store(dirty, Ordering::SeqCst);
    if !dirty {
        state.allow_exit.store(false, Ordering::SeqCst);
    }
}

#[tauri::command]
fn confirm_app_exit(app: AppHandle, state: State<'_, UnsavedState>) {
    state.allow_exit.store(true, Ordering::SeqCst);
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .manage(save::OutputFolder::default())
        .manage(open::OpenFiles::default())
        .manage(UnsavedState::default())
        .invoke_handler(tauri::generate_handler![
            save::save_file,
            save::pick_output_folder,
            save::write_to_output_folder,
            open::pick_files,
            open::read_file,
            open::recent_files,
            open::show_demo_at_startup,
            set_unsaved_changes,
            confirm_app_exit
        ])
        .setup(|app| {
            let check_updates = MenuItemBuilder::with_id("check-updates", "Check for Updates…").build(app)?;
            let load_demo = MenuItemBuilder::with_id("load-demo", "Load Demo Workspace").build(app)?;
            let demo_at_startup =
                CheckMenuItemBuilder::with_id("toggle-demo-at-startup", "Load Demo at Startup")
                    .checked(true)
                    .build(app)?;
            let quit_item = MenuItemBuilder::with_id("app-quit", "Quit MacTuner")
                .accelerator("CmdOrCtrl+Q")
                .build(app)?;
            let app_menu = SubmenuBuilder::new(app, "MacTuner")
                .about(None)
                .separator()
                .item(&check_updates)
                .separator()
                .item(&load_demo)
                .item(&demo_at_startup)
                .separator()
                .services()
                .separator()
                .hide()
                .hide_others()
                .show_all()
                .separator()
                .item(&quit_item)
                .build()?;

            let open_file = MenuItemBuilder::with_id("open-file", "Open BIN / XDF / A2L / OLS / Project…")
                .accelerator("CmdOrCtrl+O")
                .build(app)?;
            let open_recent = SubmenuBuilder::new(app, "Open Recent").build()?;
            let open_compare = MenuItemBuilder::with_id("open-compare", "Open Comparison BIN…")
                .accelerator("CmdOrCtrl+Shift+O")
                .build(app)?;
            let save_project = MenuItemBuilder::with_id("save-project", "Save Project (.mtproj)…")
                .accelerator("CmdOrCtrl+Shift+S")
                .build(app)?;
            let export_bin = MenuItemBuilder::with_id("export-bin", "Export BIN…")
                .accelerator("CmdOrCtrl+S")
                .build(app)?;
            let export_xdf = MenuItemBuilder::with_id("export-xdf", "Export XDF Definition…").build(app)?;
            let print_report = MenuItemBuilder::with_id("print-report", "Print / Save PDF…")
                .accelerator("CmdOrCtrl+P")
                .build(app)?;

            let file_menu = SubmenuBuilder::new(app, "File")
                .item(&open_file)
                .item(&open_recent)
                .item(&open_compare)
                .separator()
                .item(&save_project)
                .item(&export_bin)
                .item(&export_xdf)
                .separator()
                .item(&print_report)
                .separator()
                .close_window()
                .build()?;

            let undo_item = MenuItemBuilder::with_id("edit-undo", "Undo")
                .accelerator("CmdOrCtrl+Z")
                .build(app)?;
            let redo_item = MenuItemBuilder::with_id("edit-redo", "Redo")
                .accelerator("CmdOrCtrl+Shift+Z")
                .build(app)?;

            let edit_menu = SubmenuBuilder::new(app, "Edit")
                .item(&undo_item)
                .item(&redo_item)
                .separator()
                .cut()
                .copy()
                .paste()
                .select_all()
                .build()?;

            let view_overview = MenuItemBuilder::with_id("view-overview", "Overview")
                .accelerator("CmdOrCtrl+0")
                .build(app)?;
            let view_hex = MenuItemBuilder::with_id("view-hex", "Hex Editor")
                .accelerator("Alt+CmdOrCtrl+1")
                .build(app)?;
            let view_map = MenuItemBuilder::with_id("view-map", "Map Editor")
                .accelerator("Alt+CmdOrCtrl+2")
                .build(app)?;
            let view_compare = MenuItemBuilder::with_id("view-compare", "Multi-File Compare")
                .accelerator("Alt+CmdOrCtrl+3")
                .build(app)?;
            let view_memory = MenuItemBuilder::with_id("view-memory", "Memory Map")
                .accelerator("Alt+CmdOrCtrl+4")
                .build(app)?;
            let view_flash = MenuItemBuilder::with_id("view-flash", "Flash Preflight & Checksums")
                .accelerator("Alt+CmdOrCtrl+5")
                .build(app)?;
            let toggle_bottom_drawer = MenuItemBuilder::with_id("toggle-bottom-drawer", "Toggle Bottom Drawer")
                .accelerator("Shift+CmdOrCtrl+Y")
                .build(app)?;
            let toggle_inspector = MenuItemBuilder::with_id("toggle-inspector", "Toggle Inspector")
                .accelerator("Alt+CmdOrCtrl+I")
                .build(app)?;
            let cmd_palette = MenuItemBuilder::with_id("command-palette", "Command Palette…")
                .accelerator("CmdOrCtrl+K")
                .build(app)?;

            let view_menu = SubmenuBuilder::new(app, "View")
                .item(&view_overview)
                .separator()
                .item(&view_hex)
                .item(&view_map)
                .item(&view_compare)
                .item(&view_memory)
                .item(&view_flash)
                .separator()
                .item(&toggle_bottom_drawer)
                .item(&toggle_inspector)
                .item(&cmd_palette)
                .separator()
                .item(&PredefinedMenuItem::fullscreen(app, None)?)
                .build()?;

            let fix_cs = MenuItemBuilder::with_id("fix-checksums", "Fix Checksums").build(app)?;
            let swap_bins = MenuItemBuilder::with_id("swap-bins", "Swap Active & Comparison BIN").build(app)?;
            let toggle_favorite = MenuItemBuilder::with_id("toggle-favorite", "Toggle Favorite").build(app)?;
            let next_changed_map = MenuItemBuilder::with_id("next-changed-map", "Next Changed Map")
                .accelerator("Alt+CmdOrCtrl+Down")
                .build(app)?;
            let prev_changed_map = MenuItemBuilder::with_id("prev-changed-map", "Previous Changed Map")
                .accelerator("Alt+CmdOrCtrl+Up")
                .build(app)?;
            let tools_menu = SubmenuBuilder::new(app, "Tools")
                .item(&fix_cs)
                .item(&swap_bins)
                .separator()
                .item(&toggle_favorite)
                .item(&next_changed_map)
                .item(&prev_changed_map)
                .build()?;

            let window_menu = SubmenuBuilder::new(app, "Window")
                .minimize()
                .maximize()
                .separator()
                .close_window()
                .build()?;

            let menu = MenuBuilder::new(app)
                .items(&[&app_menu, &file_menu, &edit_menu, &view_menu, &tools_menu, &window_menu])
                .build()?;

            app.set_menu(menu)?;
            app.manage(open::MenuHandles {
                recent: open_recent,
                demo_at_startup,
            });
            open::load_recent(app.handle());
            app.on_menu_event(|app_handle, event| {
                let id = event.id().as_ref();
                if id == open::CLEAR_RECENT {
                    open::clear_recent(app_handle);
                    return;
                }
                if id == "app-quit" {
                    let state = app_handle.state::<UnsavedState>();
                    if state.dirty.load(Ordering::SeqCst) && !state.allow_exit.load(Ordering::SeqCst) {
                        let _ = app_handle.emit("mactuner-close-requested", ());
                    } else {
                        app_handle.exit(0);
                    }
                    return;
                }
                let _ = app_handle.emit("mactuner-menu", id);
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app_handle = window.app_handle();
                let state = app_handle.state::<UnsavedState>();
                if state.dirty.load(Ordering::SeqCst) && !state.allow_exit.load(Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = app_handle.emit("mactuner-close-requested", ());
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building MacTuner");

    app.run(|app_handle, event| {
        if let RunEvent::ExitRequested { api, code, .. } = event {
            let state = app_handle.state::<UnsavedState>();
            if code.is_none()
                && state.dirty.load(Ordering::SeqCst)
                && !state.allow_exit.load(Ordering::SeqCst)
            {
                api.prevent_exit();
                let _ = app_handle.emit("mactuner-close-requested", ());
            }
        }
    });
}
