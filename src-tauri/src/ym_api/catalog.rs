use super::*;
use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Serialize, Clone)]
pub struct Track {
    pub id: String,
    title: String,
    artist: String,
    cover: String,
    seconds: f64,
}
#[derive(Serialize)]
pub struct Card {
    id: String,
    title: String,
    cover: String,
    kind: &'static str,
}
#[derive(Default, Serialize)]
pub struct Page {
    tracks: Vec<Track>,
    cards: Vec<Card>,
    ids: Vec<String>,
}
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Query {
    Playlists,
    Playlist { id: String },
    Ratings { negative: bool },
    Tracks { ids: Vec<String> },
    Album { id: String },
    Artist { id: String, page: u32 },
    Search { text: String },
}
fn string(v: &Value) -> String {
    v.as_str()
        .map(String::from)
        .or_else(|| v.as_u64().map(|n| n.to_string()))
        .unwrap_or_default()
}
pub fn items(v: &Value) -> impl Iterator<Item = &Value> {
    v.as_array().into_iter().flatten()
}
fn cover(v: &Value) -> String {
    [
        &v["coverUri"],
        &v["cover"]["uri"],
        &v["cover"]["itemsUri"][0],
        &v["albums"][0]["coverUri"],
    ]
    .iter()
    .find_map(|s| s.as_str())
    .map(|s| {
        format!(
            "https://{}",
            s.trim_start_matches("https://").replace("%%", "400x400")
        )
    })
    .unwrap_or_default()
}
pub fn track(v: &Value) -> Option<Track> {
    let id = string(&v["id"]);
    valid_id(&id).ok()?;
    Some(Track {
        id,
        title: v["title"].as_str()?.into(),
        artist: items(&v["artists"])
            .filter_map(|a| a["name"].as_str())
            .collect::<Vec<_>>()
            .join(", "),
        cover: cover(v),
        seconds: v["durationMs"].as_f64().unwrap_or_default() / 1000.,
    })
}
fn cards(list: &Value, kind: &'static str) -> Vec<Card> {
    items(list)
        .filter_map(|v| {
            let id = string(if kind == "playlist" {
                &v["kind"]
            } else {
                &v["id"]
            });
            valid_id(&id).ok()?;
            Some(Card {
                id,
                title: v["title"].as_str().or(v["name"].as_str())?.into(),
                cover: cover(v),
                kind,
            })
        })
        .collect()
}
fn ids(list: &Value) -> Vec<String> {
    items(list)
        .map(|t| string(&t["id"]))
        .filter(|id| valid_id(id).is_ok())
        .collect()
}
fn ratings(negative: bool) -> &'static str {
    if negative {
        "dislikes"
    } else {
        "likes"
    }
}
#[tauri::command]
pub async fn catalog(api: State<'_, Api>, query: Query) -> Result<Page> {
    let u = api.user()?;
    let root = format!("/users/{}", u.uid);
    let mut out = Page::default();
    let fetch = |path: &str| u.fetch(u.get(path));
    match query {
        Query::Playlists => {
            out.cards = cards(&fetch(&format!("{root}/playlists/list")).await?, "playlist")
        }
        Query::Playlist { id } => {
            let v = fetch(&format!("{root}/playlists/{}", valid_id(&id)?)).await?;
            out.ids = ids(&v["tracks"]);
        }
        Query::Ratings { negative } => {
            let v = fetch(&format!("{root}/{}/tracks", ratings(negative))).await?;
            out.ids = ids(&v["library"]["tracks"]);
        }
        Query::Tracks { ids } => {
            if ids.is_empty() || ids.len() > 100 {
                return Err(FORMAT.into());
            }
            for id in &ids {
                valid_id(id)?;
            }
            let v = u
                .fetch(
                    u.post("/tracks")
                        .form(&ids.iter().map(|id| ("track-ids", id)).collect::<Vec<_>>()),
                )
                .await?;
            let map: std::collections::HashMap<_, _> = items(&v)
                .filter_map(track)
                .map(|t| (t.id.clone(), t))
                .collect();
            out.tracks = ids.iter().filter_map(|id| map.get(id).cloned()).collect();
        }
        Query::Album { id } => {
            let v = fetch(&format!("/albums/{}/with-tracks", valid_id(&id)?)).await?;
            out.tracks = items(&v["volumes"])
                .flat_map(items)
                .filter_map(track)
                .collect();
        }
        Query::Artist { id, page } => {
            let v = fetch(&format!(
                "/artists/{}/tracks?page={page}&page-size=50",
                valid_id(&id)?
            ))
            .await?;
            out.tracks = items(&v["tracks"]).filter_map(track).collect();
        }
        Query::Search { text } => {
            let v = u
                .fetch(u.get("/search").query(&[
                    ("text", text.as_str()),
                    ("type", "all"),
                    ("page", "0"),
                ]))
                .await?;
            out.tracks = items(&v["tracks"]["results"]).filter_map(track).collect();
            out.cards = cards(&v["artists"]["results"], "artist");
            out.cards.extend(cards(&v["albums"]["results"], "album"));
        }
    }
    Ok(out)
}
#[tauri::command]
pub async fn rate(api: State<'_, Api>, id: String, negative: bool, add: bool) -> Result<()> {
    let u = api.user()?;
    let action = if add { "add-multiple" } else { "remove" };
    let v = u
        .fetch(
            u.post(&format!(
                "/users/{}/{}/tracks/{action}",
                u.uid,
                ratings(negative)
            ))
            .form(&[("track-ids", valid_id(&id)?)]),
        )
        .await?;
    if v.get("revision").is_some() || v == "ok" {
        Ok(())
    } else {
        Err("Оценка не сохранена".into())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn page_shapes() {
        let v = serde_json::json!({"tracks":[{"id":123,"track":{"title":"Song","id":"123","artists":[{"name":"A"}],"durationMs":61000}}]});
        assert_eq!(ids(&v["tracks"]), ["123"]);
        assert_eq!(track(&v["tracks"][0]["track"]).unwrap().seconds, 61.);
        assert_eq!(
            cards(&serde_json::json!([{"kind":3,"title":"Mix"}]), "playlist")[0].id,
            "3"
        );
    }
}
