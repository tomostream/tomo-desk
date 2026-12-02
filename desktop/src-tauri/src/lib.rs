use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewWindow, WindowEvent};
use tomo_core::{cursor_over, Rect};

const SERVICE: &str = "tomo-desk";
/// Height of Tomo's strip in logical pixels. Room for his balloon, chat bubble and menu.
const STRIP_HEIGHT: f64 = 460.0;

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

/// Stretch the Tomo window along the bottom of the primary screen's usable area.
fn place_strip(win: &WebviewWindow) -> tauri::Result<()> {
    let monitor = match win.primary_monitor()? {
        Some(m) => m,
        None => match win.current_monitor()? {
            Some(m) => m,
            None => return Ok(()),
        },
    };
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let h = (STRIP_HEIGHT * scale).round() as u32;
    let h = h.min(area.size.height);
    win.set_size(PhysicalSize::new(area.size.width, h))?;
    win.set_position(PhysicalPosition::new(area.position.x, area.position.y + area.size.height as i32 - h as i32))?;
    Ok(())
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
        .invoke_handler(tauri::generate_handler![set_hit_regions, secret_get, secret_set, secret_delete, open_panel, quit_app])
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
            place_strip(&win)?;
            start_click_through(win, app.handle().clone());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Tomo Desk");
}
