use super::*;
use axum::{
    body::Body,
    extract::{Path, State},
    http::{header::*, HeaderMap, StatusCode},
    response::Response as Out,
    routing::get,
    Router,
};
use serde::{Deserialize, Serialize};
use std::{collections::VecDeque, sync::Arc, time::Instant};
use uuid::Uuid;
#[derive(Deserialize)]
struct Manifest {
    host: String,
    path: String,
    ts: String,
    s: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Variant {
    codec: String,
    bitrate_in_kbps: u32,
    #[serde(default)]
    preview: bool,
    download_info_url: String,
}
fn direct(xml: &str) -> Result<String> {
    let Manifest { host, path, ts, s } = quick_xml::de::from_str(xml).map_err(|_| FORMAT)?;
    let file = path
        .strip_prefix('/')
        .filter(|v| !v.is_empty())
        .ok_or(FORMAT)?;
    if host.is_empty()
        || !host
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b".-".contains(&c))
        || ts.is_empty()
        || s.is_empty()
    {
        return Err(FORMAT.into());
    }
    let digest = md5::compute(format!("XGRlBW9FXlekgbPrRHuSiA{file}{s}"));
    Ok(format!("https://{host}/get-mp3/{digest:x}/{ts}{path}"))
}
fn variants(v: Value) -> Result<Vec<Variant>> {
    let mut files: Vec<Variant> = serde_json::from_value(v).map_err(|_| FORMAT)?;
    files.retain(|v| !v.preview && matches!(v.codec.as_str(), "mp3" | "aac" | "flac"));
    files.sort_by_key(|v| std::cmp::Reverse((v.codec == "flac", v.bitrate_in_kbps)));
    Ok(files)
}

#[derive(Clone)]
pub struct Proxy {
    port: u16,
    client: Client,
    links: Arc<Mutex<VecDeque<Link>>>,
}
struct Link {
    key: String,
    url: String,
    born: Instant,
}
impl Proxy {
    pub fn bind() -> std::io::Result<Self> {
        let socket = std::net::TcpListener::bind(("127.0.0.1", 0))?;
        socket.set_nonblocking(true)?;
        let proxy = Self {
            port: socket.local_addr()?.port(),
            client: Client::builder()
                .connect_timeout(Duration::from_secs(8))
                .read_timeout(Duration::from_secs(30))
                .redirect(reqwest::redirect::Policy::limited(5))
                .build()
                .expect("CDN"),
            links: Default::default(),
        };
        let router = Router::new()
            .route("/{key}", get(pipe))
            .with_state(proxy.clone());
        tauri::async_runtime::spawn(async move {
            if let Ok(listener) = tokio::net::TcpListener::from_std(socket) {
                let _ = axum::serve(listener, router).await;
            }
        });
        Ok(proxy)
    }
    fn register(&self, url: String) -> String {
        let key = Uuid::new_v4().simple().to_string();
        let mut links = self.links.lock().unwrap();
        if links.len() >= 24 {
            links.pop_front();
        }
        links.push_back(Link {
            key: key.clone(),
            url,
            born: Instant::now(),
        });
        format!("http://127.0.0.1:{}/{key}", self.port)
    }
}
async fn pipe(
    State(proxy): State<Proxy>,
    Path(key): Path<String>,
    headers: HeaderMap,
) -> std::result::Result<Out, StatusCode> {
    let url = proxy
        .links
        .lock()
        .unwrap()
        .iter()
        .find(|l| l.key == key && l.born.elapsed().as_secs() < 7200)
        .map(|l| l.url.clone())
        .ok_or(StatusCode::NOT_FOUND)?;
    let mut req = proxy.client.get(url).header(ACCEPT_ENCODING, "identity");
    for h in [RANGE, IF_RANGE] {
        if let Some(value) = headers.get(&h) {
            req = req.header(h, value)
        }
    }
    // Only retry before handing the response body to WebView2.
    let mut attempt = 0;
    let r = loop {
        let r = req.try_clone().ok_or(StatusCode::BAD_GATEWAY)?.send().await;
        if attempt >= 2 || matches!(&r,Ok(r) if r.status()!=429&&!r.status().is_server_error()) {
            break r.map_err(|_| StatusCode::BAD_GATEWAY)?;
        }
        tokio::time::sleep(Duration::from_millis(450 << attempt)).await;
        attempt += 1;
    };
    let mut out = Out::builder()
        .status(r.status())
        .header(CACHE_CONTROL, "no-store");
    for h in [
        CONTENT_TYPE,
        CONTENT_LENGTH,
        ACCEPT_RANGES,
        CONTENT_RANGE,
        ETAG,
        LAST_MODIFIED,
    ] {
        if let Some(v) = r.headers().get(&h) {
            out = out.header(h, v)
        }
    }
    out.body(Body::from_stream(r.bytes_stream()))
        .map_err(|_| StatusCode::BAD_GATEWAY)
}
#[derive(Serialize)]
pub struct Stream {
    url: String,
    next: usize,
}
#[tauri::command]
pub async fn stream(
    api: tauri::State<'_, Api>,
    proxy: tauri::State<'_, Proxy>,
    id: String,
    start: usize,
) -> Result<Stream> {
    let user = api.user()?;
    let v = user
        .fetch(user.get(&format!("/tracks/{}/download-info", valid_id(&id)?)))
        .await?;
    for (i, file) in variants(v)?.into_iter().enumerate().skip(start) {
        let manifest_url = file.download_info_url.replacen("http://", "https://", 1);
        if !manifest_url.starts_with("https://") {
            continue;
        }
        let Ok(r) = send(proxy.client.get(manifest_url)).await else {
            continue;
        };
        if r.status().is_success() {
            if let Ok(xml) = r.text().await {
                if let Ok(url) = direct(&xml) {
                    return Ok(Stream {
                        url: proxy.register(url),
                        next: i + 1,
                    });
                }
            }
        }
    }
    Err("Трек недоступен".into())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn xml() {
        assert_eq!(direct("<download-info><host>cdn.example</host><path>/abc/file.mp3</path><ts>42</ts><s>xyz</s></download-info>").unwrap(),"https://cdn.example/get-mp3/734567c666ecef1a1c012fc572fcce15/42/abc/file.mp3");
        assert!(direct("<broken/>").is_err());
    }
    #[test]
    fn priority() {
        let v = serde_json::json!([{"codec":"mp3","bitrateInKbps":320,"downloadInfoUrl":"a"},{"codec":"aac","bitrateInKbps":128,"preview":true,"downloadInfoUrl":"b"},{"codec":"flac","bitrateInKbps":0,"downloadInfoUrl":"c"}]);
        let files = variants(v).unwrap();
        assert_eq!(files.len(), 2);
        assert_eq!(files[0].codec, "flac");
    }
    #[tokio::test]
    async fn range() {
        let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = socket.local_addr().unwrap();
        let router = Router::new().route(
            "/",
            get(|h: HeaderMap| async move {
                assert_eq!(h[RANGE], "bytes=2-4");
                (
                    StatusCode::PARTIAL_CONTENT,
                    [(ACCEPT_RANGES, "bytes"), (CONTENT_RANGE, "bytes 2-4/10")],
                    "234",
                )
            }),
        );
        tokio::spawn(async move { axum::serve(socket, router).await.unwrap() });
        let p = Proxy::bind().unwrap();
        let r = Client::new()
            .get(p.register(format!("http://{addr}/")))
            .header(RANGE, "bytes=2-4")
            .send()
            .await
            .unwrap();
        assert_eq!(r.status(), 206);
        assert_eq!(r.headers()[CONTENT_RANGE], "bytes 2-4/10");
        assert_eq!(r.headers()[ACCEPT_RANGES], "bytes");
        assert_eq!(r.text().await.unwrap(), "234");
    }
}
