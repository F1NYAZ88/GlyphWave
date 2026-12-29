pub mod auth;
mod config;
use reqwest::{Client, RequestBuilder, Response};
use serde_json::Value;
use std::{sync::Mutex, time::Duration};
pub type Result<T> = std::result::Result<T, String>;
pub const EXPIRED: &str = "Войдите в Яндекс Музыку заново";
pub const NETWORK: &str = "Не удалось подключиться к Яндексу";
pub const FORMAT: &str = "Неожиданный ответ Яндекс Музыки";

pub struct Api {
    http: Client,
    session: Mutex<Option<(String, String)>>,
    device: Mutex<Option<auth::Device>>,
}
impl Api {
    pub fn new() -> Self {
        Self {
            http: Client::builder()
                .connect_timeout(Duration::from_secs(8))
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .expect("HTTP"),
            session: Mutex::default(),
            device: Mutex::default(),
        }
    }
    fn endpoint(&self, path: &str, token: &str) -> RequestBuilder {
        self.http
            .get(format!("{}{path}", config::MUSIC))
            .header("Authorization", format!("OAuth {token}"))
            .header("X-Yandex-Music-Client", config::CLIENT)
            .header("Accept-Language", "ru")
    }
}

async fn send(request: RequestBuilder) -> Result<Response> {
    let request = request.timeout(Duration::from_secs(18));
    for attempt in 0..3 {
        let response = request.try_clone().ok_or(NETWORK)?.send().await;
        if attempt == 2
            || matches!(&response,Ok(r) if r.status().as_u16()!=429 && !r.status().is_server_error())
        {
            return response.map_err(|_| NETWORK.into());
        }
        tokio::time::sleep(Duration::from_millis(500 << attempt)).await;
    }
    unreachable!()
}
async fn result(request: RequestBuilder) -> Result<Value> {
    let r = send(request).await?;
    if r.status() == 401 {
        return Err(EXPIRED.into());
    }
    if !r.status().is_success() {
        return Err(format!("Яндекс Музыка · HTTP {}", r.status().as_u16()));
    }
    let mut v = r.json::<Value>().await.map_err(|_| FORMAT)?;
    v.get_mut("result")
        .map(Value::take)
        .ok_or_else(|| FORMAT.into())
}

pub mod artwork;
pub mod audio;
pub mod catalog;
struct User<'a> {
    api: &'a Api,
    token: String,
    uid: String,
}
impl Api {
    fn user(&self) -> Result<User<'_>> {
        let (token, uid) = self.session.lock().unwrap().clone().ok_or(EXPIRED)?;
        Ok(User {
            api: self,
            token,
            uid,
        })
    }
}
impl User<'_> {
    fn get(&self, path: &str) -> RequestBuilder {
        self.api.endpoint(path, &self.token)
    }
    fn post(&self, path: &str) -> RequestBuilder {
        self.api
            .http
            .post(format!("{}{path}", config::MUSIC))
            .header("Authorization", format!("OAuth {}", self.token))
            .header("X-Yandex-Music-Client", config::CLIENT)
            .header("Accept-Language", "ru")
    }
    async fn fetch(&self, req: RequestBuilder) -> Result<Value> {
        let response = result(req).await;
        if matches!(&response,Err(e) if e==EXPIRED) {
            let mut current = self.api.session.lock().unwrap();
            if current.as_ref().is_some_and(|(t, _)| t == &self.token) {
                *current = None;
                let _ = auth::forget();
            }
        }
        response
    }
}
fn valid_id(id: &str) -> Result<&str> {
    if id.is_empty()
        || id.len() > 160
        || !id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_:".contains(&c))
    {
        Err(FORMAT.into())
    } else {
        Ok(id)
    }
}
pub mod lyrics;
pub mod rotor;
