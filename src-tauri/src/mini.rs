use crate::{storage::dir, ym_api::Result};
use std::fs;
use tauri::{AppHandle, Manager, PhysicalPosition};

pub fn restore_position(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("mini") {
        let Some([x, y]) = dir(app)
            .ok()
            .and_then(|d| fs::read(d.join("position.json")).ok())
            .and_then(|b| serde_json::from_slice::<[i32; 2]>(&b).ok())
        else {
            return;
        };
        if window
            .available_monitors()
            .unwrap_or_default()
            .iter()
            .any(|m| {
                let p = m.position();
                let s = m.size();
                x >= p.x
                    && y >= p.y
                    && x < p.x + s.width as i32 - 80
                    && y < p.y + s.height as i32 - 50
            })
        {
            let _ = window.set_position(PhysicalPosition::new(x, y));
        }
    }
}
#[tauri::command]
pub fn switch_window(app: AppHandle, compact: bool) -> Result<()> {
    let main = app.get_webview_window("main").ok_or("Нет главного окна")?;
    let mini = app.get_webview_window("mini").ok_or("Нет мини-плеера")?;
    if !compact {
        if let Ok(p) = mini.outer_position() {
            if let Ok(root) = dir(&app) {
                let _ = fs::write(root.join("position.json"), format!("[{},{}]", p.x, p.y));
            }
        }
    }
    let (show, hide) = if compact { (mini, main) } else { (main, mini) };
    show.show()
        .and_then(|_| show.unminimize())
        .and_then(|_| show.set_focus())
        .and_then(|_| hide.hide())
        .map_err(|_| "Не удалось переключить окно".into())
}
