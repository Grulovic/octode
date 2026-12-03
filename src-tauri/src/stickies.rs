use crate::projects::Store;
use rusqlite::{Connection, OptionalExtension};
use serde_json::Value;
use tauri::{State, WebviewWindow};
pub(crate) fn read(db: &Connection) -> Result<Option<Value>, String> {
    let raw: Option<String> = db
        .query_row("SELECT document FROM global_stickies WHERE id=1", [], |r| {
            r.get(0)
        })
        .optional()
        .map_err(|e| e.to_string())?;
    raw.map(|s| serde_json::from_str(&s).map_err(|e| e.to_string()))
        .transpose()
}
fn valid_color(color: &str) -> bool {
    ["yellow", "pink", "blue", "green", "purple", "peach"].contains(&color)
        || (color.len() == 7
            && color.starts_with('#')
            && color[1..].bytes().all(|b| b.is_ascii_hexdigit()))
}
fn valid_rich_node(node: &Value, depth: usize, remaining: &mut usize) -> bool {
    if depth > 24 || *remaining == 0 {
        return false;
    }
    *remaining -= 1;
    let Some(kind) = node["type"].as_str() else {
        return false;
    };
    if ![
        "doc",
        "paragraph",
        "text",
        "hardBreak",
        "heading",
        "bulletList",
        "orderedList",
        "listItem",
        "blockquote",
        "codeBlock",
        "horizontalRule",
        "table",
        "tableRow",
        "tableCell",
        "tableHeader",
    ]
    .contains(&kind)
    {
        return false;
    }
    if kind == "text" && node["text"].as_str().is_none() {
        return false;
    }
    if let Some(marks) = node.get("marks") {
        let Some(marks) = marks.as_array() else {
            return false;
        };
        if marks.len() > 6 {
            return false;
        }
        for mark in marks {
            match mark["type"].as_str() {
                Some("bold" | "italic" | "strike" | "underline" | "code") => {}
                Some("link") => {
                    let Some(href) = mark["attrs"]["href"].as_str() else {
                        return false;
                    };
                    let lower = href.to_ascii_lowercase();
                    if !(lower.starts_with("https://") || lower.starts_with("http://"))
                        || href.chars().any(|c| c.is_control() || c.is_whitespace())
                    {
                        return false;
                    }
                }
                _ => return false,
            }
        }
    }
    if let Some(attrs) = node.get("attrs") {
        if !attrs.is_object() {
            return false;
        }
        for key in ["colspan", "rowspan"] {
            if let Some(value) = attrs.get(key) {
                if value
                    .as_u64()
                    .filter(|value| (1..=200).contains(value))
                    .is_none()
                {
                    return false;
                }
            }
        }
        if let Some(widths) = attrs.get("colwidth").filter(|value| !value.is_null()) {
            let Some(widths) = widths.as_array() else {
                return false;
            };
            if widths.len() > 200
                || widths
                    .iter()
                    .any(|value| value.as_u64().filter(|value| *value <= 10000).is_none())
            {
                return false;
            }
        }
    }
    if let Some(children) = node.get("content") {
        let Some(children) = children.as_array() else {
            return false;
        };
        if !children
            .iter()
            .all(|child| valid_rich_node(child, depth + 1, remaining))
        {
            return false;
        }
    }
    true
}
pub(crate) fn validate(board: &Value) -> Result<(), String> {
    let notes = board["notes"].as_array().ok_or("Invalid Stickies notes")?;
    let tags = board["tags"].as_array().ok_or("Invalid Stickies tags")?;
    if notes.len() > 1000 || tags.len() > 100 || board.to_string().len() > 4 * 1024 * 1024 {
        return Err("Stickies exceeds its size limit".into());
    }
    let mut tag_ids = std::collections::HashSet::new();
    for tag in tags {
        let id = tag["id"].as_str().ok_or("Invalid tag ID")?;
        let color = tag["color"].as_str().ok_or("Invalid tag color")?;
        if id.is_empty()
            || !tag_ids.insert(id)
            || tag["name"]
                .as_str()
                .filter(|s| !s.trim().is_empty() && s.len() <= 100)
                .is_none()
            || color.len() != 7
            || !color.starts_with('#')
            || !color[1..].bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Err("Invalid Stickies tag".into());
        }
    }
    for id in ["todo", "testing", "review", "closed"] {
        if !tag_ids.contains(id) {
            return Err("Keep the four default Stickies tags".into());
        }
    }
    let mut ids = std::collections::HashSet::new();
    for note in notes {
        if !ids.insert(note["id"].as_str().ok_or("Invalid note ID")?)
            || note["title"].as_str().filter(|s| s.len() <= 500).is_none()
            || !valid_color(note["color"].as_str().unwrap_or(""))
        {
            return Err("Invalid Sticky note".into());
        }
        if let Some(width) = note.get("width") {
            if width.as_u64().filter(|n| (370..=800).contains(n)).is_none() {
                return Err("Sticky width must be between 370 and 800".into());
            }
        }
        let mut previous = 0;
        for (index, item) in note["items"]
            .as_array()
            .ok_or("Invalid Sticky items")?
            .iter()
            .enumerate()
        {
            let depth = item["depth"].as_u64().ok_or("Invalid indentation")?;
            if depth > 6
                || (index == 0 && depth != 0)
                || depth > previous + 1
                || !ids.insert(item["id"].as_str().ok_or("Invalid item ID")?)
                || item["text"].as_str().filter(|s| s.len() <= 10000).is_none()
                || !tag_ids.contains(item["tagId"].as_str().unwrap_or(""))
            {
                return Err("Invalid Sticky list item".into());
            }
            previous = depth;
            if let Some(content) = item.get("content") {
                if content["type"] != "doc"
                    || content.to_string().len() > 100000
                    || !valid_rich_node(content, 0, &mut 3000)
                {
                    return Err("Invalid Sticky rich text".into());
                }
            }
        }
    }
    Ok(())
}
pub(crate) fn write(db: &Connection, board: &Value) -> Result<(), String> {
    validate(board)?;
    db.execute("INSERT INTO global_stickies(id,document) VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET document=excluded.document", [board.to_string()]).map_err(|e| e.to_string())?;
    Ok(())
}
#[tauri::command]
pub fn load_stickies(
    window: WebviewWindow,
    store: State<'_, Store>,
) -> Result<Option<Value>, String> {
    if window.label() != "main" {
        return Err("Stickies is only available in the main window".into());
    }
    let db = store.0.lock().map_err(|e| e.to_string())?;
    read(&db)
}
#[tauri::command]
pub fn save_stickies(
    window: WebviewWindow,
    store: State<'_, Store>,
    board: Value,
    expected: Option<Value>,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("Stickies is only available in the main window".into());
    }
    save_checked(&store, board.clone(), expected)?;
    Ok(board)
}
fn save_checked(store: &Store, board: Value, expected: Option<Value>) -> Result<(), String> {
    let mut db = store.0.lock().map_err(|e| e.to_string())?;
    let tx = db.transaction().map_err(|e| e.to_string())?;
    if read(&tx)? != expected {
        return Err(
            "Stickies changed since loading. Your edits are kept; copy them before reloading."
                .into(),
        );
    }
    write(&tx, &board)?;
    tx.commit().map_err(|e| e.to_string())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    pub(crate) fn fixture() -> Value {
        serde_json::json!({"tags":[
        {"id":"todo","name":"Todo","color":"#9296a0"},
        {"id":"testing","name":"Testing","color":"#82aaff"},
        {"id":"review","name":"Review","color":"#e5a063"},
        {"id":"closed","name":"Closed","color":"#91bc87"},
        {"id":"custom","name":"Blocked","color":"#b9a0d9"}],
        "notes":[{"id":"note","title":"Checklist","color":"yellow","items":[
            {"id":"parent","text":"Ship","tagId":"todo","depth":0},
            {"id":"child","text":"Verify","tagId":"custom","depth":1}]}]})
    }
    #[test]
    fn stickies_persist_and_reject_stale_or_invalid_writes() {
        let store = Store::open(std::path::Path::new(":memory:")).unwrap();
        let board = fixture();
        save_checked(&store, board.clone(), None).unwrap();
        assert_eq!(read(&store.0.lock().unwrap()).unwrap(), Some(board.clone()));
        let mut next = board.clone();
        next["notes"][0]["title"] = "Changed".into();
        assert!(save_checked(&store, next.clone(), None).is_err());
        let mut width = next.clone();
        width["notes"][0]["width"] = 369.into();
        assert!(validate(&width).is_err());
        width["notes"][0]["width"] = 520.into();
        assert!(validate(&width).is_ok());
        let mut bad = next.clone();
        bad["notes"][0]["items"][0]["depth"] = 2.into();
        assert!(save_checked(&store, bad, Some(board.clone())).is_err());
        save_checked(&store, next.clone(), Some(board)).unwrap();
        assert_eq!(read(&store.0.lock().unwrap()).unwrap(), Some(next));
    }
    #[test]
    fn rich_text_round_trips_and_rejects_unsafe_or_unbounded_content() {
        let store = Store::open(std::path::Path::new(":memory:")).unwrap();
        let mut board = fixture();
        board["notes"][0]["items"][0]["content"] = serde_json::json!({"type":"doc","content":[
            {"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"Ship","marks":[{"type":"bold"}]}]},
            {"type":"table","content":[{"type":"tableRow","content":[{"type":"tableCell","attrs":{"colspan":1,"rowspan":1,"colwidth":null},"content":[{"type":"paragraph"}]}]}]}
        ]});
        save_checked(&store, board.clone(), None).unwrap();
        assert_eq!(read(&store.0.lock().unwrap()).unwrap(), Some(board.clone()));
        let mut unsafe_link = board.clone();
        unsafe_link["notes"][0]["items"][0]["content"]["content"][0]["content"][0]["marks"] =
            serde_json::json!([{"type":"link","attrs":{"href":"javascript:alert(1)"}}]);
        assert!(validate(&unsafe_link).is_err());
        let mut unknown = board.clone();
        unknown["notes"][0]["items"][0]["content"]["content"][0]["type"] = "script".into();
        assert!(validate(&unknown).is_err());
        let mut oversized = board.clone();
        oversized["notes"][0]["items"][0]["content"]["content"][0]["content"][0]["text"] =
            "x".repeat(100001).into();
        assert!(validate(&oversized).is_err());
        assert_eq!(read(&store.0.lock().unwrap()).unwrap(), Some(board));
    }
}
