use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewWindow, WindowEvent};
use tomo_core::{cursor_over, Rect};

const SERVICE: &str = "tomo-desk";
/// Height of Tomo's strip in logical pixels. Room for his balloon, chat bubble and menu.
const STRIP_HEIGHT: f64 = 540.0;

#[derive(Default)]
struct Hits(Mutex<Vec<Rect>>);

/// The frontend reports every rectangle that should catch the mouse (Tomo, balloons, menu, chat).
#[tauri::command]
fn set_hit_regions(rects: Vec<Rect>, state: State<Hits>) {
    if let Ok(mut g) = state.0.lock() {
        *g = rects;
    }
}

fn entry(key: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, key).map_err(|e| e.to_string())
}

/// Session tokens live in the OS keychain, never in a file.
#[tauri::command]
fn secret_get(key: String) -> Result<Option<String>, String> {
    match entry(&key)?.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn secret_set(key: String, value: String) -> Result<(), String> {
    entry(&key)?.set_password(&value).map_err(|e| e.to_string())
}

#[tauri::command]
fn secret_delete(key: String) -> Result<(), String> {
    match entry(&key)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn open_panel(app: AppHandle, tab: String) -> Result<(), String> {
    let win = app.get_webview_window("panel").ok_or("panel window missing")?;
    win.show().map_err(|e| e.to_string())?;
    let _ = win.unminimize();
    let _ = win.set_focus();
    let _ = win.emit("panel-tab", tab);
    Ok(())
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
struct DeskDock {
    monitor: Option<String>,
    x_ratio: f64,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DockInfo {
    monitor: Option<String>,
    width: f64,
    height: f64,
    cursor_x: Option<f64>,
    changed: bool,
}

fn dock_file(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|p| p.join("desk-dock.json"))
}

fn load_dock(app: &AppHandle) -> DeskDock {
    let Some(path) = dock_file(app) else {
        return DeskDock { monitor: None, x_ratio: 0.78 };
    };
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(DeskDock { monitor: None, x_ratio: 0.78 })
}

fn save_dock(app: &AppHandle, dock: &DeskDock) {
    let Some(path) = dock_file(app) else { return };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::write(path, serde_json::to_vec(dock).unwrap_or_default());
}

fn monitor_id(m: &tauri::Monitor) -> String {
    m.name().map(|s| s.to_string()).unwrap_or_else(|| {
        let p = m.work_area().position;
        format!("pos:{},{}", p.x, p.y)
    })
}

fn pick_monitor(win: &WebviewWindow, name: Option<&str>, cursor: Option<(f64, f64)>) -> Option<tauri::Monitor> {
    if let Some((x, y)) = cursor {
        if let Ok(Some(m)) = win.monitor_from_point(x, y) {
            return Some(m);
        }
    }
    let list = win.available_monitors().ok().unwrap_or_default();
    if let Some(n) = name {
        if let Some(m) = list.into_iter().find(|m| monitor_id(m) == n) {
            return Some(m);
        }
    }
    win.current_monitor().ok().flatten().or_else(|| win.primary_monitor().ok().flatten())
}

/// Stretch the Tomo window along the bottom of a screen's usable area, above the taskbar or dock.
fn place_on(win: &WebviewWindow, mon: &tauri::Monitor) -> tauri::Result<()> {
    let scale = mon.scale_factor();
    let area = mon.work_area();
    let h = (STRIP_HEIGHT * scale).round() as u32;
    let h = h.min(area.size.height);
    win.set_size(PhysicalSize::new(area.size.width, h))?;
    win.set_position(PhysicalPosition::new(
        area.position.x,
        area.position.y + area.size.height as i32 - h as i32,
    ))?;
    Ok(())
}

fn logical_cursor_x(win: &WebviewWindow, mon: &tauri::Monitor) -> Option<f64> {
    let cur = win.cursor_position().ok()?;
    let scale = mon.scale_factor();
    let area = mon.work_area();
    Some((cur.x - area.position.x as f64) / scale)
}

fn dock_info(mon: &tauri::Monitor, cursor_x: Option<f64>, changed: bool) -> DockInfo {
    let scale = mon.scale_factor();
    let area = mon.work_area();
    DockInfo {
        monitor: Some(monitor_id(mon)),
        width: area.size.width as f64 / scale,
        height: STRIP_HEIGHT.min(area.size.height as f64 / scale),
        cursor_x,
        changed,
    }
}

fn place_strip(win: &WebviewWindow, app: &AppHandle) -> tauri::Result<()> {
    let saved = load_dock(app);
    if let Some(mon) = pick_monitor(win, saved.monitor.as_deref(), None) {
        place_on(win, &mon)?;
    }
    Ok(())
}

/// Dock the strip to the saved or named display, or to the display under the cursor.
/// The window stays on the usable bottom edge (above the taskbar on Windows, the Dock on Mac).
#[tauri::command]
fn dock_strip(app: AppHandle, monitor_name: Option<String>, follow_cursor: Option<bool>) -> Result<DockInfo, String> {
    let win = app.get_webview_window("tomo").ok_or("tomo window missing")?;
    let cursor = if follow_cursor.unwrap_or(false) {
        win.cursor_position().ok().map(|p| (p.x, p.y))
    } else {
        None
    };
    let mon = pick_monitor(&win, monitor_name.as_deref(), cursor).ok_or("no monitor")?;
    let current = win.current_monitor().ok().flatten();
    let changed = current.as_ref().map(|c| monitor_id(c) != monitor_id(&mon)).unwrap_or(true);
    if changed {
        place_on(&win, &mon).map_err(|e| e.to_string())?;
    }
    Ok(dock_info(&mon, logical_cursor_x(&win, &mon), changed))
}

#[tauri::command]
fn save_desk_pos(app: AppHandle, monitor: Option<String>, x_ratio: f64) -> Result<(), String> {
    save_dock(&app, &DeskDock { monitor, x_ratio: x_ratio.clamp(0.0, 1.0) });
    Ok(())
}

#[tauri::command]
fn load_desk_pos(app: AppHandle) -> DeskDock {
    load_dock(&app)
}

/// Click-through except over Tomo: poll the cursor and flip `ignore cursor events`.
fn start_click_through(win: WebviewWindow, app: AppHandle) {
    let _ = win.set_ignore_cursor_events(true);
    std::thread::spawn(move || {
        let mut ignoring = true;
        loop {
            std::thread::sleep(Duration::from_millis(25));
            let (Ok(cur), Ok(pos), Ok(size)) = (win.cursor_position(), win.outer_position(), win.outer_size()) else {
                continue;
            };
            let scale = win.scale_factor().unwrap_or(1.0);
            let over = {
                let hits = app.state::<Hits>();
                let g = hits.0.lock().map(|g| g.clone()).unwrap_or_default();
                cursor_over(&g, (cur.x, cur.y), (pos.x as f64, pos.y as f64), (size.width as f64, size.height as f64), scale)
            };
            let want_ignore = !over;
            if want_ignore != ignoring {
                if win.set_ignore_cursor_events(want_ignore).is_ok() {
                    ignoring = want_ignore;
                }
            }
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // A second launch (or a tomodesk:// link) is handed to the running copy.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("tomo") {
                let _ = w.show();
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .manage(Hits::default())
        .invoke_handler(tauri::generate_handler![set_hit_regions, secret_get, secret_set, secret_delete, open_panel, quit_app, dock_strip, save_desk_pos, load_desk_pos])
        .on_window_event(|window, event| {
            // Closing the control panel only hides it.
            if window.label() == "panel" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .setup(|app| {
            #[cfg(any(windows, target_os = "linux"))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                // In development the installer has not registered the scheme yet.
                let _ = app.deep_link().register_all();
            }
            let win = app.get_webview_window("tomo").ok_or("tomo window missing")?;
            place_strip(&win, &app.handle())?;
            start_click_through(win, app.handle().clone());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Tomo Desk");
}
