use crate::ym_api::Result;
use serde_json::Value;
use std::{fs, path::PathBuf};
use tauri::{AppHandle, Manager};

pub fn dir(app: &AppHandle) -> Result<PathBuf> {
    let root = app
        .path()
        .app_data_dir()
        .map_err(|_| "Нет папки приложения")?;
    fs::create_dir_all(&root).map_err(|_| "Не удалось создать папку")?;
    Ok(root)
}
#[tauri::command]
pub fn load_settings(app: AppHandle) -> Result<Value> {
    let p = dir(&app)?.join("settings.json");
    if !p.exists() {
        return Ok(Value::Null);
    }
    serde_json::from_slice(&fs::read(p).map_err(|_| "Не удалось прочитать настройки")?)
        .map_err(|_| "Настройки повреждены".into())
}
#[tauri::command]
pub fn save_settings(app: AppHandle, settings: Value) -> Result<()> {
    let path = dir(&app)?.join("settings.json");
    let tmp = path.with_extension("tmp");
    let data = settings.to_string();
    if data.len() > 131072 {
        return Err("Слишком много настроек".into());
    }
    fs::write(&tmp, data)
        .and_then(|_| fs::rename(tmp, path))
        .map_err(|_| "Не удалось сохранить настройки".into())
}
fn visual_path(app: &AppHandle, id: &str) -> Result<PathBuf> {
    let (name, ext) = id.split_once('.').ok_or("Некорректный файл")?;
    if !matches!(ext, "gif" | "webp" | "png" | "json" | "txt")
        || name.len() != 32
        || !name.bytes().all(|c| c.is_ascii_hexdigit())
    {
        return Err("Некорректный файл".into());
    }
    Ok(dir(app)?.join("visuals").join(id))
}
const MAX: usize = 16 * 1024 * 1024;
#[tauri::command]
pub fn save_visual(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String> {
    let ext = request
        .headers()
        .get("x-format")
        .and_then(|v| v.to_str().ok())
        .ok_or("Нет формата")?;
    let id = format!("{}.{ext}", uuid::Uuid::new_v4().simple());
    let path = visual_path(&app, &id)?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Ожидался файл".into());
    };
    if bytes.is_empty() || bytes.len() > MAX {
        return Err("Размер файла от 1 байта до 16 МБ".into());
    }
    fs::create_dir_all(path.parent().unwrap())
        .and_then(|_| fs::write(path, bytes))
        .map_err(|_| "Не удалось сохранить файл")?;
    Ok(id)
}
#[tauri::command]
pub fn read_visual(app: AppHandle, id: String) -> Result<tauri::ipc::Response> {
    let path = visual_path(&app, &id)?;
    if fs::metadata(&path).map_err(|_| "Файл удалён")?.len() > MAX as u64 {
        return Err("Файл слишком большой".into());
    }
    Ok(tauri::ipc::Response::new(
        fs::read(path).map_err(|_| "Файл недоступен")?,
    ))
}
#[tauri::command]
pub fn delete_visual(app: AppHandle, id: String) -> Result<()> {
    match fs::remove_file(visual_path(&app, &id)?) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err("Не удалось удалить файл".into()),
    }
}
