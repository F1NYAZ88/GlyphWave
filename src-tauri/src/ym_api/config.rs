pub const MUSIC: &str = "https://api.music.yandex.net";
pub const OAUTH: &str = "https://oauth.yandex.ru";
pub const CLIENT: &str = "YandexMusicAndroid/24023621";

pub fn credentials() -> super::Result<(String, String)> {
    let read = |name| {
        std::env::var(name)
            .ok()
            .filter(|v| !v.is_empty())
            .ok_or_else(|| {
                format!("Для входа по коду задайте {name} в окружении. Можно войти по токену.")
            })
    };
    Ok((
        read("GLYPHWAVE_CLIENT_ID")?,
        read("GLYPHWAVE_CLIENT_SECRET")?,
    ))
}
// Shared protocol constant paired with CLIENT. See MarshalX utils/sign_request.py.
pub const LYRICS_PARAMETER: &[u8] = b"p93jhgh689SBReK6ghtw62";
