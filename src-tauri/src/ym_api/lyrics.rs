use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use hmac::{Hmac, Mac};
use sha2::Sha256;

fn sign(id: &str, ts: &str) -> Result<String> {
    let number = id
        .split(':')
        .next()
        .ok_or(FORMAT)?
        .parse::<u64>()
        .map_err(|_| FORMAT)?;
    let mut mac = Hmac::<Sha256>::new_from_slice(config::LYRICS_PARAMETER).map_err(|_| FORMAT)?;
    mac.update(format!("{number}{ts}").as_bytes());
    Ok(STANDARD.encode(mac.finalize().into_bytes()))
}
fn plain(v: &Value) -> Option<String> {
    let l = &v["lyrics"];
    l["fullLyrics"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .or(l["lyrics"].as_str())
        .map(String::from)
}
#[tauri::command]
pub async fn lyrics(api: tauri::State<'_, Api>, id: String) -> Result<Option<String>> {
    let u = api.user()?;
    let id = valid_id(&id)?;
    let ts = chrono::Utc::now().timestamp().to_string();
    if let Ok(signature) = sign(id, &ts) {
        for format in ["LRC", "TEXT"] {
            let req = u.get(&format!("/tracks/{id}/lyrics")).query(&[
                ("format", format),
                ("timeStamp", &ts),
                ("sign", &signature),
            ]);
            let v = match u.fetch(req).await {
                Ok(v) => v,
                Err(e) if e == EXPIRED => return Err(e),
                _ => continue,
            };
            let Some(uri) = v["downloadUrl"]
                .as_str()
                .filter(|s| s.starts_with("https://"))
            else {
                continue;
            };
            if let Ok(r) = send(api.http.get(uri)).await {
                if r.status().is_success() && r.content_length().unwrap_or(0) < 1024 * 1024 {
                    if let Ok(s) = r.text().await {
                        if !s.trim().is_empty() {
                            return Ok(Some(s));
                        }
                    }
                }
            }
        }
    }
    match u.fetch(u.get(&format!("/tracks/{id}/supplement"))).await {
        Ok(v) => Ok(plain(&v)),
        Err(e) if e.ends_with("404") => Ok(None),
        Err(e) => Err(e),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fallback() {
        assert_eq!(sign("12:34", "123").unwrap(), sign("12", "123").unwrap());
        assert_eq!(
            plain(&serde_json::json!({"lyrics":{"fullLyrics":"one\ntwo","lyrics":"one"}}))
                .as_deref(),
            Some("one\ntwo")
        );
    }
}
