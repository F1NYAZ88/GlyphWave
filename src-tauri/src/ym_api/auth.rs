use super::*;
use keyring::Entry;
use serde::{Deserialize, Serialize};
use std::time::Instant;
use tauri::State;
use uuid::Uuid;

const VAULT: &str = "Ошибка диспетчера учётных данных Windows";
fn entry() -> Result<Entry> {
    Entry::new("io.glyphwave.player", "yandex").map_err(|_| VAULT.into())
}
pub(super) fn forget() -> Result<()> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        _ => Err(VAULT.into()),
    }
}
#[derive(Serialize)]
pub struct Profile {
    uid: String,
    name: String,
    plus: bool,
}
fn profile(v: &Value) -> Result<Profile> {
    let a = &v["account"];
    let uid = a["uid"]
        .as_u64()
        .map(|n| n.to_string())
        .or_else(|| a["uid"].as_str().map(String::from))
        .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
        .ok_or(EXPIRED)?;
    Ok(Profile {
        uid,
        name: a["displayName"]
            .as_str()
            .or(a["login"].as_str())
            .unwrap_or("Слушатель")
            .into(),
        plus: v["plus"]["hasPlus"].as_bool().unwrap_or(false),
    })
}
impl Api {
    async fn verify(&self, t: &str) -> Result<Profile> {
        if t.is_empty() || t.len() > 2048 || !t.bytes().all(|b| b.is_ascii_graphic()) {
            return Err("Проверьте токен".into());
        }
        profile(&result(self.endpoint("/account/status", t)).await?)
    }
    fn activate(&self, t: String, p: Profile) -> Result<Profile> {
        let mut guard = self.session.lock().unwrap();
        entry()?.set_password(&t).map_err(|_| VAULT)?;
        *guard = Some((t, p.uid.clone()));
        Ok(p)
    }
}
#[tauri::command]
pub async fn restore(api: State<'_, Api>) -> Result<Option<Profile>> {
    let t = match entry()?.get_password() {
        Ok(t) => t,
        Err(keyring::Error::NoEntry) => return Ok(None),
        _ => return Err(VAULT.into()),
    };
    match api.verify(&t).await {
        Ok(p) => {
            *api.session.lock().unwrap() = Some((t, p.uid.clone()));
            Ok(Some(p))
        }
        Err(e) if e == EXPIRED => {
            forget()?;
            Ok(None)
        }
        Err(e) => Err(e),
    }
}
#[tauri::command]
pub async fn login(api: State<'_, Api>, token: String) -> Result<Profile> {
    let t = token.trim().to_owned();
    let p = api.verify(&t).await?;
    api.activate(t, p)
}
#[tauri::command]
pub fn logout(api: State<Api>) -> Result<()> {
    *api.device.lock().unwrap() = None;
    *api.session.lock().unwrap() = None;
    forget()
}

#[derive(Deserialize, Serialize, Clone)]
pub struct Device {
    #[serde(skip_serializing)]
    device_code: String,
    user_code: String,
    verification_url: String,
    interval: u64,
    expires_in: u64,
    #[serde(skip)]
    deadline: Option<Instant>,
}
#[derive(Deserialize)]
struct Poll {
    access_token: Option<String>,
    error: Option<String>,
}
#[tauri::command]
pub async fn device_begin(api: State<'_, Api>, app: tauri::AppHandle) -> Result<Device> {
    let (client, _) = config::credentials()?;
    let file = crate::storage::dir(&app)?.join("device.id");
    let id = std::fs::read_to_string(&file)
        .ok()
        .and_then(|s| Uuid::parse_str(&s).ok())
        .unwrap_or_else(Uuid::new_v4)
        .simple()
        .to_string();
    std::fs::write(file, &id).map_err(|_| "Ошибка сохранения устройства")?;
    let mut d: Device = send(
        api.http
            .post(format!("{}/device/code", config::OAUTH))
            .form(&[
                ("client_id", client.as_str()),
                ("device_id", &id),
                ("device_name", "GlyphWave Windows"),
            ]),
    )
    .await?
    .json()
    .await
    .map_err(|_| "Не удалось получить код. Проверьте параметры OAuth.")?;
    if d.verification_url.trim_end_matches('/') != "https://oauth.yandex.ru/device" {
        return Err(FORMAT.into());
    }
    d.deadline = Some(Instant::now() + Duration::from_secs(d.expires_in.min(1800)));
    *api.device.lock().unwrap() = Some(d.clone());
    Ok(d)
}
#[tauri::command]
pub fn device_open(api: State<Api>) -> Result<()> {
    let guard = api.device.lock().unwrap();
    let d = guard.as_ref().ok_or("Запросите код")?;
    open::that(&d.verification_url).map_err(|_| "Не удалось открыть браузер".into())
}
#[tauri::command]
pub fn device_cancel(api: State<Api>) {
    *api.device.lock().unwrap() = None
}
#[tauri::command]
pub async fn device_poll(api: State<'_, Api>) -> Result<Option<Profile>> {
    let d = api.device.lock().unwrap().clone().ok_or("Вход отменён")?;
    if d.deadline.is_none_or(|t| Instant::now() >= t) {
        return Err("Срок действия кода истёк".into());
    }
    let (client, secret) = config::credentials()?;
    let poll: Poll = send(api.http.post(format!("{}/token", config::OAUTH)).form(&[
        ("grant_type", "device_code"),
        ("code", &d.device_code),
        ("client_id", &client),
        ("client_secret", &secret),
    ]))
    .await?
    .json()
    .await
    .map_err(|_| FORMAT)?;
    if poll.error.as_deref() == Some("authorization_pending") {
        return Ok(None);
    }
    let t = poll
        .access_token
        .ok_or("Вход не подтверждён. Проверьте настройки OAuth или запросите новый код.")?;
    let p = api.verify(&t).await?;
    let mut guard = api.device.lock().unwrap();
    if guard
        .as_ref()
        .is_none_or(|v| v.device_code != d.device_code)
    {
        return Ok(None);
    }
    *guard = None;
    api.activate(t, p).map(Some)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn status() {
        let p=profile(&serde_json::json!({"account":{"uid":1234,"displayName":"Имя"},"plus":{"hasPlus":true}})).unwrap();
        assert_eq!(p.uid, "1234");
        assert!(p.plus);
    }
    #[test]
    fn public_code() {
        let d:Device=serde_json::from_value(serde_json::json!({"device_code":"hidden","user_code":"ABCD","verification_url":"https://oauth.yandex.ru/device","interval":5,"expires_in":600})).unwrap();
        assert!(!serde_json::to_string(&d).unwrap().contains("hidden"));
    }
}
