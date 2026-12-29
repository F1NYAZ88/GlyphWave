use super::{
    catalog::{items, track, Track},
    *,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::State;

#[derive(Serialize)]
pub struct Batch {
    session: String,
    batch: String,
    tracks: Vec<Track>,
}
fn batch(v: &Value, session: Option<&str>) -> Result<Batch> {
    if v["unknownSession"] == true || v["terminated"] == true {
        return Err("Сессия волны завершена".into());
    }
    Ok(Batch {
        session: session
            .or(v["radioSessionId"].as_str())
            .ok_or(FORMAT)?
            .into(),
        batch: v["batchId"].as_str().ok_or(FORMAT)?.into(),
        tracks: items(&v["sequence"])
            .filter_map(|s| track(&s["track"]))
            .collect(),
    })
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Filters {
    seeds: Vec<String>,
    mood_energy: Option<String>,
    diversity: Option<String>,
    language: Option<String>,
}
fn new_body(f: &Filters) -> Value {
    let mut seeds = f.seeds.clone();
    if !seeds.iter().any(|s| !s.starts_with("setting")) {
        seeds.insert(0, "user:onyourwave".into());
    }
    json!({"seeds":seeds,"queue":[],"includeTracksInResponse":true,"interactive":true})
}
#[tauri::command]
pub async fn wave(
    api: State<'_, Api>,
    session: Option<String>,
    queue: Vec<String>,
    filters: Filters,
) -> Result<Batch> {
    let u = api.user()?;
    let (path, body) = if let Some(id) = session.as_deref() {
        (
            format!("/rotor/session/{}/tracks", valid_id(id)?),
            json!({"queue":queue}),
        )
    } else {
        let body = new_body(&filters);
        if filters.mood_energy.is_some()
            || filters.diversity.is_some()
            || filters.language.is_some()
        {
            let settings = json!({"type":"rotor","moodEnergy":filters.mood_energy.as_deref().unwrap_or("all"),"diversity":filters.diversity.as_deref().unwrap_or("default"),"language":filters.language.as_deref().unwrap_or("any")});
            u.fetch(
                u.post("/rotor/station/user:onyourwave/settings3")
                    .json(&settings),
            )
            .await?;
        }
        ("/rotor/session/new".into(), body)
    };
    let v = u.fetch(u.post(&path).json(&body)).await?;
    batch(&v, session.as_deref())
}
#[derive(Serialize)]
pub struct Choice {
    group: String,
    label: String,
    value: String,
    seed: bool,
}
fn choices(v: &Value, stations: &Value) -> Vec<Choice> {
    let mut out = vec![];
    for group in ["moodEnergy", "diversity", "language"] {
        for item in items(&v["settingRestrictions"][group]["possibleValues"]) {
            let seed = item["serializedSeed"].as_str().filter(|s| !s.is_empty());
            if let (Some(label), Some(value)) =
                (item["name"].as_str(), seed.or(item["value"].as_str()))
            {
                out.push(Choice {
                    group: group.into(),
                    label: label.into(),
                    value: value.into(),
                    seed: seed.is_some(),
                })
            }
        }
    }
    let blocks = items(&v["blocks"]).flat_map(|b| items(&b["items"]));
    for s in blocks.chain(items(stations).map(|s| &s["station"])) {
        if let (Some(kind), Some(tag), Some(label)) = (
            s["id"]["type"].as_str(),
            s["id"]["tag"].as_str(),
            s["name"].as_str(),
        ) {
            if !matches!(
                kind,
                "genre" | "mood" | "activity" | "context" | "tag" | "epoch"
            ) {
                continue;
            }
            let value = format!("{kind}:{tag}");
            if !out.iter().any(|o| o.value == value) {
                out.push(Choice {
                    group: "station".into(),
                    label: label.into(),
                    value,
                    seed: true,
                })
            }
        }
    }
    out
}
#[tauri::command]
pub async fn wave_options(api: State<'_, Api>) -> Result<Vec<Choice>> {
    let u = api.user()?;
    let v = u
        .fetch(u.get("/rotor/wave/settings?seeds=user:onyourwave"))
        .await?;
    let stations = match u.fetch(u.get("/rotor/stations/list?language=ru")).await {
        Err(e) if e == EXPIRED => return Err(e),
        r => r.unwrap_or_default(),
    };
    Ok(choices(&v, &stations))
}
#[derive(Deserialize, Serialize, PartialEq, Copy, Clone)]
#[serde(rename_all = "camelCase")]
pub enum Event {
    RadioStarted,
    TrackStarted,
    TrackFinished,
    Skip,
    Like,
    Dislike,
    Unlike,
    Undislike,
}
#[derive(Deserialize)]
pub struct Feedback {
    session: String,
    batch: String,
    id: String,
    kind: Event,
    seconds: f64,
    timestamp: i64,
}
fn payload(f: &Feedback) -> Result<Value> {
    let ts = chrono::DateTime::from_timestamp_millis(f.timestamp)
        .ok_or(FORMAT)?
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let mut v = json!({"batchId":f.batch,"event":{"type":f.kind,"timestamp":ts}});
    if f.kind == Event::RadioStarted {
        v["from"] = json!("radio-web")
    } else {
        v["event"]["trackId"] = json!(f.id)
    }
    if matches!(f.kind, Event::Skip | Event::TrackFinished | Event::Dislike) {
        v["event"]["totalPlayedSeconds"] = json!(f.seconds.max(0.))
    }
    Ok(v)
}
#[tauri::command]
pub async fn feedback(api: State<'_, Api>, data: Feedback) -> Result<()> {
    let u = api.user()?;
    u.fetch(
        u.post(&format!(
            "/rotor/session/{}/feedback",
            valid_id(&data.session)?
        ))
        .json(&payload(&data)?),
    )
    .await?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn next() {
        let v = json!({"batchId":"b","sequence":[{"type":"track","track":{"id":12,"title":"Test","artists":[]}},{"type":"ad"}]});
        let b = batch(&v, Some("s")).unwrap();
        assert_eq!(b.session, "s");
        assert_eq!(b.tracks[0].id, "12");
        let f = Filters {
            seeds: vec!["settingDiversity:discover".into()],
            ..Default::default()
        };
        assert_eq!(
            new_body(&f)["seeds"],
            json!(["user:onyourwave", "settingDiversity:discover"])
        );
    }
    #[test]
    fn events() {
        for kind in [
            Event::RadioStarted,
            Event::TrackStarted,
            Event::TrackFinished,
            Event::Skip,
            Event::Like,
            Event::Dislike,
        ] {
            let v = payload(&Feedback {
                session: "s".into(),
                batch: "b".into(),
                id: "42".into(),
                kind,
                seconds: 4.75,
                timestamp: 1704067200000,
            })
            .unwrap();
            assert_eq!(v["batchId"], "b");
            assert_eq!(v["event"]["timestamp"], "2024-01-01T00:00:00.000Z");
            assert_eq!(v["event"]["trackId"].is_null(), kind == Event::RadioStarted);
            if matches!(kind, Event::Dislike | Event::Skip | Event::TrackFinished) {
                assert_eq!(v["event"]["totalPlayedSeconds"], 4.75)
            }
        }
    }
    #[test]
    fn options() {
        let a = choices(
            &json!({"settingRestrictions":{"language":{"possibleValues":[{"value":"any","name":"Любой"}]}}}),
            &json!([{"station":{"id":{"type":"genre","tag":"rock"},"name":"Рок"}}]),
        );
        assert_eq!(a[1].value, "genre:rock");
        assert_eq!(a[0].value, "any");
    }
}
