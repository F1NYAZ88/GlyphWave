#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod storage;
mod ym_api;
use ym_api::lyrics::lyrics;
use ym_api::rotor::*;
use ym_api::{audio::*, catalog::*};
mod mini;
use mini::switch_window;
use storage::*;
use tauri::Manager;
use ym_api::artwork::load_artwork;
use ym_api::auth::*;
fn main() {
    tauri::Builder::default()
        .manage(ym_api::Api::new())
        .setup(|app| {
            app.manage(Proxy::bind()?);
            mini::restore_position(app.handle());
            Ok(())
        })
        .on_window_event(|w, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if w.label() == "mini" {
                    api.prevent_close();
                    let _ = mini::switch_window(w.app_handle().clone(), false);
                } else {
                    w.app_handle().exit(0);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            restore,
            login,
            logout,
            device_begin,
            device_open,
            device_wait,
            device_cancel,
            load_settings,
            save_settings,
            catalog,
            load_artwork,
            rate,
            stream,
            stream_failure,
            wave,
            wave_options,
            feedback,
            lyrics,
            save_visual,
            read_visual,
            delete_visual,
            switch_window
        ])
        .run(tauri::generate_context!())
        .expect("GlyphWave");
}
