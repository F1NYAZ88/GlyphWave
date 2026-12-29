use super::*;
use keyring::Entry;
use serde::Serialize;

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

const CODE_EXPIRED: &str = "Срок действия кода истёк. Запросите новый код.";
const CANCELLED: &str = "Вход отменён";
const VERIFY_URL: &str = "https://oauth.yandex.ru/device";
const SHORT_URL: &str = "https://ya.ru/device";

#[derive(Serialize, Clone)]
pub struct Prompt {
    id: String,
    user_code: String,
    verification_url: &'static str,
    expires_in: u64,
    shared_client: bool,
}

// This object stays in Rust. Only Prompt can cross the IPC boundary.
struct Flow {
    client: yamuse::Client,
    options: yamuse::DeviceAuthOptions,
    device_code: String,
    interval: Duration,
    deadline: tokio::time::Instant,
}
pub struct Device {
    prompt: Prompt,
    flow: Option<Flow>,
    cancel: Option<tokio::sync::oneshot::Sender<()>>,
}

fn oauth_error(error: &yamuse::Error) -> String {
    use yamuse::Error;
    match error {
        Error::DeviceAuth(s) if s.contains("expired_token") || s.contains("code_expired") => {
            CODE_EXPIRED
        }
        Error::DeviceAuth(s) if s.contains("access_denied") => {
            "Яндекс не получил разрешение на вход."
        }
        Error::RateLimited { .. } => "Слишком много попыток. Попробуйте через минуту.",
        Error::Network(_) | Error::TimedOut => NETWORK,
        Error::Unauthorized(_) | Error::BadRequest(_) => "Яндекс отклонил запрос на вход по коду.",
        _ => "Не удалось подтвердить вход через Яндекс ID. Попробуйте ещё раз.",
    }
    .into()
}

impl Device {
    async fn request(api: &Api, device_id: String) -> Result<Self> {
        let client = yamuse::Client::builder()
            .http_client(api.http.clone())
            .timeout(Duration::from_secs(18))
            .build()
            .map_err(|_| NETWORK)?;
        let (options, shared_client) = config::device_options(device_id);
        let code = client
            .request_device_code(&options)
            .await
            .map_err(|e| oauth_error(&e))?;
        Self::from_response(client, options, shared_client, code)
    }
    fn from_response(
        client: yamuse::Client,
        options: yamuse::DeviceAuthOptions,
        shared_client: bool,
        code: yamuse::models::DeviceCode,
    ) -> Result<Self> {
        let verification_url = match code
            .verification_url
            .as_deref()
            .map(|s| s.trim_end_matches('/'))
        {
            Some(VERIFY_URL) => VERIFY_URL,
            Some(SHORT_URL) => SHORT_URL,
            _ => return Err(FORMAT.into()),
        };
        let expires_in = code.expires_in.filter(|n| *n > 0).ok_or(FORMAT)?.min(1800);
        let interval = Duration::from_secs(code.interval.unwrap_or(5).max(3).min(expires_in));
        let prompt = Prompt {
            id: Uuid::new_v4().to_string(),
            verification_url,
            user_code: code
                .user_code
                .filter(|s| !s.trim().is_empty())
                .ok_or(FORMAT)?,
            expires_in,
            shared_client,
        };
        let flow = Flow {
            client,
            options,
            interval,
            device_code: code.device_code.filter(|s| !s.is_empty()).ok_or(FORMAT)?,
            deadline: tokio::time::Instant::now() + Duration::from_secs(expires_in),
        };
        Ok(Self {
            prompt,
            flow: Some(flow),
            cancel: None,
        })
    }
    fn start(&mut self) -> Result<(Flow, tokio::sync::oneshot::Receiver<()>)> {
        let flow = self.flow.take().ok_or("Вход уже выполняется")?;
        let (sender, receiver) = tokio::sync::oneshot::channel();
        self.cancel = Some(sender);
        Ok((flow, receiver))
    }
}
impl Flow {
    async fn poll(&self) -> std::result::Result<Option<yamuse::models::OAuthToken>, yamuse::Error> {
        self.client
            .poll_device_token(&self.device_code, &self.options)
            .await
    }
    async fn wait(&self) -> Result<String> {
        let mut delay = self.interval;
        loop {
            tokio::time::sleep(delay).await;
            match self.poll().await {
                Ok(None) => delay = self.interval,
                Ok(Some(t)) => {
                    return t
                        .access_token
                        .filter(|s| !s.is_empty())
                        .ok_or_else(|| FORMAT.into())
                }
                Err(yamuse::Error::DeviceAuth(e)) if e.contains("slow_down") => {
                    delay += Duration::from_secs(5);
                }
                Err(e) if e.is_retryable() => {
                    delay = e
                        .retry_after()
                        .unwrap_or(delay * 2)
                        .min(Duration::from_secs(45))
                        .max(self.interval);
                }
                Err(e) => return Err(oauth_error(&e)),
            }
        }
    }
}

#[tauri::command]
pub async fn device_begin(api: State<'_, Api>, app: tauri::AppHandle) -> Result<Prompt> {
    let file = crate::storage::dir(&app)?.join("device.id");
    let id = std::fs::read_to_string(&file)
        .ok()
        .and_then(|s| Uuid::parse_str(&s).ok())
        .unwrap_or_else(Uuid::new_v4)
        .simple()
        .to_string();
    std::fs::write(file, &id).map_err(|_| "Ошибка сохранения устройства")?;
    let device = Device::request(&api, id).await?;
    let prompt = device.prompt.clone();
    *api.device.lock().unwrap() = Some(device);
    Ok(prompt)
}
#[tauri::command]
pub fn device_open(api: State<Api>, id: String) -> Result<()> {
    let url = {
        let guard = api.device.lock().unwrap();
        guard
            .as_ref()
            .filter(|d| d.prompt.id == id)
            .ok_or(CANCELLED)?
            .prompt
            .verification_url
    };
    open::that(url).map_err(|_| format!("Откройте {url} в браузере"))
}
fn remove(device: &mut Option<Device>, id: &str) -> bool {
    if device.as_ref().is_some_and(|d| d.prompt.id == id) {
        *device = None;
        true
    } else {
        false
    }
}
#[tauri::command]
pub fn device_cancel(api: State<Api>, id: String) -> bool {
    remove(&mut api.device.lock().unwrap(), &id)
}
#[tauri::command]
pub async fn device_wait(api: State<'_, Api>, id: String) -> Result<Option<Profile>> {
    let (flow, cancel) = {
        let mut guard = api.device.lock().unwrap();
        let Some(device) = guard.as_mut().filter(|d| d.prompt.id == id) else {
            return Ok(None);
        };
        device.start()?
    };
    // Dropping the sender cancels sleep, a pending HTTP call, or the profile check.
    let verified = tokio::select! {
        _=cancel=>return Ok(None),
        result=async{
            let token=tokio::time::timeout_at(flow.deadline,flow.wait()).await.map_err(|_|CODE_EXPIRED)??;
            let p=api.verify(&token).await?;
            Ok::<_,String>((token,p))
        }=>result
    };
    let mut guard = api.device.lock().unwrap();
    if !remove(&mut guard, &id) {
        return Ok(None);
    }
    let (token, p) = verified?;
    api.activate(token, p).map(Some)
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
    fn sample(url: &str) -> Result<Device> {
        let response=serde_json::from_value(serde_json::json!({"device_code":"hidden","user_code":"ABCD","verification_url":url,"interval":5,"expires_in":600})).unwrap();
        Device::from_response(
            yamuse::Client::anonymous().unwrap(),
            Default::default(),
            true,
            response,
        )
    }
    #[test]
    fn public_code() {
        let d = sample(VERIFY_URL).unwrap();
        let v = serde_json::to_value(&d.prompt).unwrap();
        assert_eq!(v["user_code"], "ABCD");
        assert_eq!(v.as_object().unwrap().len(), 5);
        assert_eq!(
            sample(SHORT_URL).unwrap().prompt.verification_url,
            SHORT_URL
        );
        assert!(!v.to_string().contains("hidden"));
        assert!(sample("https://oauth.yandex.ru/device?redirect=elsewhere").is_err());
    }
    #[tokio::test]
    async fn cancellation_is_scoped_to_the_current_attempt() {
        let mut d = sample(VERIFY_URL).unwrap();
        let id = d.prompt.id.clone();
        let (_, mut cancelled) = d.start().unwrap();
        assert!(d.start().is_err());
        let mut slot = Some(d);
        assert!(!remove(&mut slot, "another attempt"));
        assert!(matches!(
            cancelled.try_recv(),
            Err(tokio::sync::oneshot::error::TryRecvError::Empty)
        ));
        assert!(remove(&mut slot, &id));
        assert!(cancelled.await.is_err());
    }
    #[test]
    fn oauth_errors_never_expose_response_text() {
        let err = yamuse::Error::DeviceAuth("expired_token private response".into());
        assert_eq!(oauth_error(&err), CODE_EXPIRED);
        assert!(
            !oauth_error(&yamuse::Error::Network("private response".into())).contains("private")
        );
    }
    #[tokio::test]
    #[ignore = "Contacts Yandex OAuth. No code is printed and no user signs in."]
    async fn live_device_pending() -> Result<()> {
        let d = Device::request(&Api::new(), Uuid::new_v4().simple().to_string()).await?;
        assert!(d.prompt.shared_client);
        let flow = d.flow.unwrap();
        tokio::time::sleep(flow.interval).await;
        assert!(flow.poll().await.map_err(|e| oauth_error(&e))?.is_none());
        Ok(())
    }
}
