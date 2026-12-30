use super::*;
use axum::{
    body::Body,
    extract::{Path, State},
    http::{header::*, HeaderMap, StatusCode},
    response::Response as Out,
    routing::get,
    Router,
};
use futures_util::TryStreamExt;
use serde::{Deserialize, Serialize};
use std::{
    collections::VecDeque,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Instant,
};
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
    interrupted: Arc<AtomicBool>,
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
            interrupted: Default::default(),
        });
        format!("http://127.0.0.1:{}/{key}", self.port)
    }
    fn interrupted(&self, key: &str) -> bool {
        let key = key.strip_prefix('/').unwrap_or(key);
        self.links
            .lock()
            .unwrap()
            .iter()
            .any(|link| link.key == key && link.interrupted.load(Ordering::Relaxed))
    }
}

// HTMLMediaElement exposes neither the upstream status nor errors after headers.
#[tauri::command]
pub fn stream_failure(key: String, proxy: tauri::State<'_, Proxy>) -> bool {
    proxy.interrupted(&key)
}

async fn pipe(
    State(proxy): State<Proxy>,
    Path(key): Path<String>,
    headers: HeaderMap,
) -> std::result::Result<Out, StatusCode> {
    let (url, interrupted) = proxy
        .links
        .lock()
        .unwrap()
        .iter()
        .find(|l| l.key == key && l.born.elapsed().as_secs() < 7200)
        .map(|l| (l.url.clone(), l.interrupted.clone()))
        .ok_or(StatusCode::NOT_FOUND)?;
    let mut req = proxy.client.get(url).header(ACCEPT_ENCODING, "identity");
    for h in [RANGE, IF_RANGE] {
        if let Some(value) = headers.get(&h) {
            req = req.header(h, value)
        }
    }
    // Only retry before handing the response body to WebView2.
    let r = send_with_retries(req).await.map_err(|error| {
        interrupted.store(error == NETWORK, Ordering::Relaxed);
        StatusCode::BAD_GATEWAY
    })?;
    interrupted.store(transient(r.status()), Ordering::Relaxed);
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
    let body = r.bytes_stream().inspect_err(move |_| {
        interrupted.store(true, Ordering::Relaxed);
    });
    out.body(Body::from_stream(body))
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
    let requests = variants(v)?
        .into_iter()
        .enumerate()
        .skip(start)
        .filter_map(|(i, file)| {
            let manifest_url = file.download_info_url.replacen("http://", "https://", 1);
            manifest_url
                .starts_with("https://")
                .then(|| (i, proxy.client.get(manifest_url)))
        });
    select_stream(&proxy, requests).await
}

async fn manifest(request: RequestBuilder) -> Result<String> {
    let response = send(request).await?;
    if !response.status().is_success() {
        return Err(FORMAT.into());
    }
    direct(&response.text().await.map_err(|_| NETWORK)?)
}

async fn select_stream(
    proxy: &Proxy,
    requests: impl Iterator<Item = (usize, RequestBuilder)>,
) -> Result<Stream> {
    let mut failure = "Трек недоступен";
    for (i, request) in requests {
        match manifest(request).await {
            Ok(url) => {
                return Ok(Stream {
                    url: proxy.register(url),
                    next: i + 1,
                })
            }
            Err(error) if error == NETWORK => failure = NETWORK,
            Err(_) => {}
        }
    }
    Err(failure.into())
}
#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::{stream, StreamExt};

    async fn fixtures() -> String {
        let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = socket.local_addr().unwrap();
        let router = Router::new()
            .route("/busy", get(|| async { StatusCode::TOO_MANY_REQUESTS }))
            .route("/down", get(|| async { StatusCode::SERVICE_UNAVAILABLE }))
            .route("/expired", get(|| async { StatusCode::UNAUTHORIZED }))
            .route("/invalid", get(|| async { "invalid" }))
            .route("/manifest", get(|| async {
                "<download-info><host>cdn.example</host><path>/abc.mp3</path><ts>42</ts><s>xyz</s></download-info>"
            }))
            .route("/cut", get(|| async {
                // Send headers and one chunk before terminating the connection.
                let first = stream::once(async { Ok::<_,std::io::Error>("abc") });
                let end = stream::once(async {
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    Err(std::io::Error::from(std::io::ErrorKind::ConnectionReset))
                });
                ([(CONTENT_LENGTH,"10")], Body::from_stream(first.chain(end)))
            }));
        tokio::spawn(async move { axum::serve(socket, router).await.unwrap() });
        format!("http://{addr}")
    }

    #[tokio::test]
    async fn metadata_distinguishes_network_from_invalid_data_and_expiry() {
        let root = fixtures().await;
        let client = Api::new().http;
        for (path, expected) in [
            ("busy", NETWORK),
            ("cut", NETWORK),
            ("invalid", FORMAT),
            ("expired", EXPIRED),
        ] {
            assert_eq!(
                result(client.get(format!("{root}/{path}")))
                    .await
                    .unwrap_err(),
                expected
            );
        }
    }

    #[tokio::test]
    async fn manifests_retry_only_when_no_fallback_works() {
        let root = fixtures().await;
        let proxy = Proxy::bind().unwrap();
        let requests = |paths: [&str; 2]| {
            paths
                .map(|p| proxy.client.get(format!("{root}/{p}")))
                .into_iter()
                .enumerate()
        };
        let resolved = select_stream(&proxy, requests(["cut", "manifest"]))
            .await
            .unwrap();
        assert_eq!(resolved.next, 2);
        let failed = select_stream(&proxy, requests(["down", "missing"])).await;
        assert_eq!(failed.err().as_deref(), Some(NETWORK));
        let missing = select_stream(&proxy, requests(["missing", "invalid"])).await;
        assert_eq!(missing.err().as_deref(), Some("Трек недоступен"));
    }

    #[tokio::test]
    async fn proxy_detects_interruption_per_link_even_after_headers() {
        let root = fixtures().await;
        let proxy = Proxy::bind().unwrap();
        let client = Client::new();
        let cut = proxy.register(format!("{root}/cut"));
        let down = proxy.register(format!("{root}/down"));
        let missing = proxy.register(format!("{root}/missing"));
        let r = client.get(&cut).send().await.unwrap();
        assert_eq!(r.status(), 200);
        assert!(r.bytes().await.is_err());
        assert!(proxy.interrupted(reqwest::Url::parse(&cut).unwrap().path()));
        assert_eq!(client.get(&down).send().await.unwrap().status(), 503);
        assert!(proxy.interrupted(down.rsplit('/').next().unwrap()));
        assert_eq!(client.get(&missing).send().await.unwrap().status(), 404);
        assert!(!proxy.interrupted(missing.rsplit('/').next().unwrap()));
        assert!(!proxy.interrupted("unknown"));
    }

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
