use super::{catalog::items, Api, Result};
use reqwest::{Client, Url};
use serde_json::Value;
use std::time::Duration;
use tauri::{ipc::Response, State};
use tokio::sync::Semaphore;

const LIMIT: usize = 2 * 1024 * 1024;
static SLOTS: Semaphore = Semaphore::const_new(6);
const MUSIC_AVATARS: &str = "music-avatars.music.yandex.net";
const AVATARS: &str = "avatars.yandex.net";
const MIRROR: &str = "avatars.mds.yandex.net";

// Treat both catalog fields and IPC arguments as untrusted. Never forward the
// account authorization header, cookies or WebView referrer to an image host.
fn image_url(value: &str, size: &str) -> Option<Url> {
    let value = value.trim();
    if value.is_empty() || value.len() > 2048 || value.contains('\\') {
        return None;
    }
    let path = value
        .strip_prefix("https://")
        .or_else(|| value.strip_prefix("http://"))
        .unwrap_or(value)
        .trim_start_matches('/');
    let path = path.replace("%25%25", size).replace("%%", size);
    let mut url = Url::parse(&format!("https://{path}")).ok()?;
    if !matches!(
        url.host_str()?,
        MUSIC_AVATARS
            | AVATARS
            | MIRROR
            | "avatars.yandex.ru"
            | "avatars.mds.yandex.ru"
            | "avatars.yandex.com"
            | "avatars.mds.yandex.com"
    ) || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || !url.path().starts_with("/get-")
    {
        return None;
    }
    url.set_fragment(None);
    Some(url)
}

pub(super) fn covers(v: &Value) -> Vec<String> {
    let mut sources = Vec::new();
    for item in std::iter::once(v).chain(items(&v["albums"])) {
        for field in [
            &item["coverUri"],
            &item["cover"]["uri"],
            &item["cover"],
            &item["ogImage"],
            &item["cover"]["itemsUri"][0],
        ] {
            let Some(s) = field.as_str() else { continue };
            if image_url(s, "400x400").is_some() && !sources.iter().any(|other| other == s) {
                sources.push(s.to_owned());
                if sources.len() == 4 {
                    return sources;
                }
            }
        }
    }
    sources
}

fn variants(sources: &[String]) -> Vec<Url> {
    let mut out = Vec::new();
    for size in ["400x400", "200x200"] {
        for s in sources.iter().take(4) {
            let Some(mut url) = image_url(s, size) else {
                continue;
            };
            if size == "200x200" {
                let mirror = if url.host_str() == Some(MIRROR) {
                    AVATARS
                } else {
                    MIRROR
                };
                if url.set_host(Some(mirror)).is_err() {
                    continue;
                }
            }
            if !out.contains(&url) {
                out.push(url)
            }
        }
    }
    out
}

fn raster(data: &[u8]) -> bool {
    data.starts_with(&[0xff, 0xd8, 0xff])
        || data.starts_with(b"\x89PNG\r\n\x1a\n")
        || data.starts_with(b"GIF87a")
        || data.starts_with(b"GIF89a")
        || (data.starts_with(b"RIFF") && data.get(8..12) == Some(b"WEBP"))
}

async fn fetch(client: &Client, url: Url) -> Option<Vec<u8>> {
    // Api::http has redirects disabled. A redirect never bypasses image_url.
    let mut response = client
        .get(url)
        .header("Accept", "image/webp,image/png,image/jpeg,image/gif")
        .timeout(Duration::from_secs(18))
        .send()
        .await
        .ok()?;
    if !response.status().is_success()
        || response.content_length().unwrap_or_default() > LIMIT as u64
    {
        return None;
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if bytes.len() + chunk.len() > LIMIT {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    raster(&bytes).then_some(bytes)
}

async fn download(client: &Client, sources: &[String]) -> Option<Vec<u8>> {
    let _slot = SLOTS.acquire().await.ok()?;
    for url in variants(sources) {
        if let Some(data) = fetch(client, url).await {
            return Some(data);
        }
    }
    None
}

#[tauri::command]
pub async fn load_artwork(api: State<'_, Api>, sources: Vec<String>) -> Result<Response> {
    download(&api.http, &sources)
        .await
        .map(Response::new)
        .ok_or_else(|| "Нет обложки".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    const SAMPLE: &str = "avatars.yandex.net/get-music-content/95061/89c14a7d.a.5239478-1/%%";
    const CURRENT: &str =
        "music-avatars.music.yandex.net/get-music-content/16334817/daef4251.a.1193829-5/%%";

    #[test]
    fn current_catalog_cover_survives_parsing_and_has_a_legacy_fallback() {
        let value = json!({
            "id": "10994777", "title": "Sapphire",
            "coverUri": CURRENT, "ogImage": CURRENT,
            "albums": [{"coverUri": CURRENT}]
        });
        let track = super::super::catalog::track(&value).unwrap();
        let ipc = serde_json::to_value(track).unwrap();
        assert_eq!(ipc["cover"], json!([CURRENT]));
        let urls = variants(&covers(&value));
        assert_eq!(
            urls[0].as_str(),
            format!("https://{}", CURRENT.replace("%%", "400x400"))
        );
        assert_eq!(urls[1].host_str(), Some(MIRROR));
        assert!(urls[1].path().ends_with("/200x200"));
    }

    #[test]
    fn cover_fallbacks() {
        let v = json!({"coverUri":"","ogImage":"//avatars.yandex.net/get-music-content/1/og/%%",
            "albums":[{"coverUri":null},{"coverUri":SAMPLE},{"coverUri":SAMPLE}]});
        let urls = variants(&covers(&v));
        assert_eq!(
            urls[0].as_str(),
            "https://avatars.yandex.net/get-music-content/1/og/400x400"
        );
        assert_eq!(
            urls[1].as_str(),
            format!("https://{}", SAMPLE.replace("%%", "400x400"))
        );
        assert_eq!(urls[2].host_str(), Some(MIRROR));
        assert!(urls[2].path().ends_with("/200x200"));
        assert_eq!(urls.len(), 4);
        assert_eq!(covers(&json!({"cover":{"itemsUri":[SAMPLE]}})), [SAMPLE]);
    }
    #[test]
    fn validate_host_and_scheme() {
        let url = image_url(
            "http://avatars.mds.yandex.net/get-music-content/a/%25%25",
            "400x400",
        )
        .unwrap();
        assert_eq!(
            url.as_str(),
            "https://avatars.mds.yandex.net/get-music-content/a/400x400"
        );
        for bad in [
            "",
            "http://127.0.0.1/get-image",
            "https://avatars.yandex.net.evil.test/get-image",
            "https://music-avatars.music.yandex.net.evil.test/get-image",
            "https://avatars.yandex.net@localhost/get-image",
            "avatars.yandex.net:8000/get-image",
            "avatars.yandex.net/other",
        ] {
            assert!(image_url(bad, "200x200").is_none())
        }
        assert!(!raster(b"<html>Error</html>"));
        assert!(!raster(b"<svg></svg>"));
    }
    #[tokio::test]
    #[ignore = "Checks a public album cover on the Yandex image CDN"]
    async fn live_artwork() {
        let api = Api::new();
        for source in [CURRENT, SAMPLE] {
            let v = json!({"albums":[{"coverUri":source}]});
            let data = download(&api.http, &covers(&v))
                .await
                .expect("Public cover");
            assert!(data.len() > 1000 && raster(&data));
        }
    }
}
