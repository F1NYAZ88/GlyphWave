pub const MUSIC: &str = "https://api.music.yandex.net";

pub const CLIENT: &str = "YandexMusicAndroid/24023621";

pub fn device_options(device_id: String) -> (yamuse::DeviceAuthOptions, bool) {
    let read = |name| std::env::var(name).ok().filter(|v| !v.trim().is_empty());
    let mut options = yamuse::DeviceAuthOptions {
        device_id: Some(device_id),
        device_name: "GlyphWave Windows".into(),
        ..Default::default()
    };
    // Never mix an override with the other half of the library's default pair.
    let custom = read("GLYPHWAVE_CLIENT_ID").zip(read("GLYPHWAVE_CLIENT_SECRET"));
    let shared = custom.is_none();
    if let Some((id, secret)) = custom {
        options.client_id = id;
        options.client_secret = secret;
    }
    (options, shared)
}
// Shared protocol constant paired with CLIENT. See MarshalX utils/sign_request.py.
pub const LYRICS_PARAMETER: &[u8] = b"p93jhgh689SBReK6ghtw62";
