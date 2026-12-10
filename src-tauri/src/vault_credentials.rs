//! Project-owned credentials. Tool documents contain references; Vault owns the secrets.
use crate::{
    projects::Store,
    secrets::{self, SecretValue, Secrets, Vault},
    vaults::{self, VaultDocument, VaultItem},
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::{json, Value};
use tauri::{State, WebviewWindow};

fn raw_tool(db: &Connection, project: &str, tool: &str) -> Result<Option<Value>, String> {
    let raw: Option<String> = db
        .query_row(
            "SELECT document FROM tool_documents WHERE project_id=?1 AND tool=?2",
            params![project, tool],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    raw.map(|raw| serde_json::from_str(&raw).map_err(|_| "Invalid saved settings".into()))
        .transpose()
}
fn put_tool(db: &Connection, project: &str, tool: &str, document: &Value) -> Result<(), String> {
    let raw = serde_json::to_string(document).map_err(|e| e.to_string())?;
    if document["version"] != 1 || raw.len() > 4 * 1024 * 1024 {
        return Err("Invalid tool document version or size".into());
    }
    db.execute("INSERT INTO tool_documents(project_id,tool,document) VALUES (?1,?2,?3) ON CONFLICT(project_id,tool) DO UPDATE SET document=excluded.document", params![project,tool,raw]).map_err(|e|e.to_string())?;
    Ok(())
}
fn project_vault(
    db: &Connection,
    project: &str,
    name: &str,
    secrets: &impl Secrets,
) -> Result<VaultDocument, String> {
    let meta: Option<(String, String)> = db
        .query_row(
            "SELECT name,revision FROM global_vaults WHERE id=?1",
            [project],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let (name, revision) = meta.unwrap_or((name.into(), String::new()));
    let items = if revision.is_empty() {
        vec![]
    } else {
        serde_json::from_str(&secrets.get(project, &revision)?)
            .map_err(|_| "Invalid encrypted vault contents")?
    };
    Ok(VaultDocument {
        id: project.into(),
        project_id: project.into(),
        name,
        revision,
        items,
    })
}
fn credential_kind(connection: &Value, tool: &str) -> Option<&'static str> {
    if tool == "database" {
        return (connection["engine"] != "sqlite").then_some("login");
    }
    match connection["auth"].as_str() {
        Some("password") => Some("login"),
        Some("key") => Some("privateKey"),
        Some("agent") => Some("agent"),
        _ => None,
    }
}
fn secret_value(
    connection: &Value,
    field: &str,
    project: &str,
    secrets: &impl Secrets,
) -> Result<String, String> {
    let value: SecretValue =
        serde_json::from_value(connection.get(field).cloned().unwrap_or(json!({})))
            .map_err(|_| "Invalid credential field")?;
    secrets::resolve(&value, project, secrets)
}
pub fn read_key(path: &str) -> Result<String, String> {
    use std::io::Read;
    let error = "Could not read the private key file. Check its location and permissions.";
    let metadata = std::fs::metadata(path).map_err(|_| error)?;
    const LIMIT: u64 = 1024 * 1024;
    if !metadata.is_file() || metadata.len() > LIMIT {
        return Err("The private key must be a regular file up to 1 MB.".into());
    }
    let file = std::fs::File::open(path).map_err(|_| error)?;
    if !file.metadata().map_err(|_| error)?.is_file() {
        return Err(error.into());
    }
    let mut bytes = Vec::new();
    file.take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| error)?;
    if bytes.len() as u64 > LIMIT {
        return Err("The private key exceeds 1 MB.".into());
    }
    let value = String::from_utf8(bytes).map_err(|_| "The private key is not UTF-8 text.")?;
    validate_key(&value)?;
    Ok(value)
}
pub(crate) fn validate_key(value: &str) -> Result<(), String> {
    let text = value.trim();
    if value.len() > 1024 * 1024
        || ![
            "OPENSSH PRIVATE KEY",
            "RSA PRIVATE KEY",
            "EC PRIVATE KEY",
            "DSA PRIVATE KEY",
            "PRIVATE KEY",
            "ENCRYPTED PRIVATE KEY",
        ]
        .iter()
        .any(|kind| {
            text.starts_with(&format!("-----BEGIN {kind}-----"))
                && text.ends_with(&format!("-----END {kind}-----"))
        })
    {
        return Err("Choose a supported private key, rather than its .pub file.".into());
    }
    Ok(())
}
fn legacy_item(
    connection: &Value,
    tool: &str,
    project: &str,
    secrets: &impl Secrets,
) -> Result<VaultItem, String> {
    let kind = credential_kind(connection, tool).ok_or("Unknown authentication method")?;
    let mut item = VaultItem {
        id: uuid::Uuid::new_v4().to_string(),
        kind: kind.into(),
        label: connection["name"]
            .as_str()
            .unwrap_or("Credentials")
            .chars()
            .take(200)
            .collect(),
        username: connection["username"].as_str().unwrap_or("").into(),
        ..Default::default()
    };
    if kind == "login" {
        item.value = secret_value(connection, "password", project, secrets)?;
    }
    if kind == "privateKey" {
        item.passphrase = secret_value(connection, "passphrase", project, secrets)?;
        item.key_path = connection["keyPath"].as_str().unwrap_or("").into();
        match read_key(&item.key_path) {
            Ok(key) => {
                item.value = key;
                item.key_path.clear();
            }
            Err(error) => {
                item.issue = format!("Import the private key to finish migration. {error}")
            }
        }
    }
    Ok(item)
}
fn strip_credentials(connection: &mut Value, item_id: &str) {
    connection["vaultItemId"] = item_id.into();
    connection["username"] = "".into();
    connection["password"] = json!({"id":"","value":"","secret":true,"hasSecret":false});
    if connection.get("auth").is_some() {
        connection["keyPath"] = "".into();
        connection["passphrase"] = json!({"id":"","value":"","secret":true,"hasSecret":false});
    }
    connection
        .as_object_mut()
        .unwrap()
        .remove("credentialDraft");
}
/// Called inside the caller's transaction; a failed secret write never changes saved metadata.
pub fn migrate_in(
    db: &Connection,
    project: &str,
    name: &str,
    secrets: &impl Secrets,
) -> Result<(), String> {
    let mut changed = Vec::new();
    for tool in ["servers", "database"] {
        if let Some(doc) = raw_tool(db, project, tool)? {
            let needs = doc["connections"].as_array().is_some_and(|items| {
                items.iter().any(|c| {
                    credential_kind(c, tool).is_some()
                        && c["vaultItemId"].as_str().unwrap_or("").is_empty()
                })
            });
            if needs {
                changed.push((tool, doc));
            }
        }
    }
    if changed.is_empty() {
        return Ok(());
    }
    let mut vault = project_vault(db, project, name, secrets)?;
    for (tool, doc) in &mut changed {
        for c in doc["connections"]
            .as_array_mut()
            .ok_or("Invalid connections")?
        {
            if credential_kind(c, tool).is_none()
                || !c["vaultItemId"].as_str().unwrap_or("").is_empty()
            {
                continue;
            }
            let item = legacy_item(c, tool, project, secrets)?;
            strip_credentials(c, &item.id);
            vault.items.push(item);
        }
    }
    vaults::encrypt(&mut vault, secrets)?;
    vaults::write(db, &vault)?;
    for (tool, doc) in changed {
        put_tool(db, project, tool, &doc)?;
    }
    Ok(())
}
pub fn migrate_project(store: &Store, project: &str, secrets: &impl Secrets) -> Result<(), String> {
    let name = store.get(project)?.name;
    let mut db = store.0.lock().map_err(|e| e.to_string())?;
    let tx = db.transaction().map_err(|e| e.to_string())?;
    migrate_in(&tx, project, &name, secrets)?;
    tx.commit().map_err(|e| e.to_string())
}
pub fn migrate_all(store: &Store, secrets: &impl Secrets) -> Result<(), String> {
    for project in store.list()? {
        migrate_project(store, &project.id, secrets)?;
    }
    Ok(())
}
pub fn save_tool(
    store: &Store,
    project: &str,
    tool: &str,
    mut document: Value,
    expected: Option<&Value>,
    secrets: &impl Secrets,
) -> Result<Value, String> {
    let name = store.get(project)?.name;
    let mut db = store.0.lock().map_err(|e| e.to_string())?;
    let tx = db.transaction().map_err(|e| e.to_string())?;
    let previous = raw_tool(&tx, project, tool)?.unwrap_or(Value::Null);
    if expected.is_some_and(|e| *e != previous) {
        return Err("Tool settings changed while saving. Read them again before retrying.".into());
    }
    let mut vault = project_vault(&tx, project, &name, secrets)?;
    let mut changed = false;
    for c in document["connections"]
        .as_array_mut()
        .ok_or("Invalid connections")?
    {
        let Some(kind) = credential_kind(c, tool) else {
            if tool == "database" && c["engine"] == "sqlite" {
                c.as_object_mut().unwrap().remove("vaultItemId");
                c.as_object_mut().unwrap().remove("credentialDraft");
                continue;
            }
            return Err("Unknown authentication method".into());
        };
        let reference = c["vaultItemId"].as_str().unwrap_or("").to_string();
        let item_id = if reference.is_empty() {
            let mut item: VaultItem = if let Some(draft) =
                c.get("credentialDraft").filter(|v| !v.is_null())
            {
                serde_json::from_value(draft.clone()).map_err(|_| "Invalid new credential")?
            } else {
                if c["username"].as_str().unwrap_or("").is_empty()
                    && c["keyPath"].as_str().unwrap_or("").is_empty()
                    && c["password"]["value"].as_str().unwrap_or("").is_empty()
                    && c["password"]["hasSecret"] != true
                {
                    return Err(
                        "Choose or create a Vault credential before saving this connection.".into(),
                    );
                }
                legacy_item(c, tool, project, secrets)?
            };
            if item.kind != kind {
                return Err("Credential type does not match the connection authentication.".into());
            }
            if kind == "privateKey" && !item.value.is_empty() {
                validate_key(&item.value)?;
                item.key_path.clear();
                item.issue.clear();
            }
            let id = item.id.clone();
            if let Some(existing) = vault.items.iter().find(|i| i.id == id) {
                let owns_item = previous["connections"]
                    .as_array()
                    .is_some_and(|connections| {
                        connections
                            .iter()
                            .any(|saved| saved["id"] == c["id"] && saved["vaultItemId"] == id)
                    });
                if !owns_item || existing != &item {
                    return Err("This credential was already saved. Choose the existing item, or create a new one.".into());
                }
            } else {
                vault.items.push(item);
                changed = true;
            }
            id
        } else {
            if !vault
                .items
                .iter()
                .any(|i| i.id == reference && i.kind == kind)
            {
                return Err("The selected credential is missing or incompatible. Choose an item from this project's Vault.".into());
            }
            reference
        };
        strip_credentials(c, &item_id);
    }
    if changed {
        vaults::encrypt(&mut vault, secrets)?;
        vaults::write(&tx, &vault)?;
    }
    put_tool(&tx, project, tool, &document)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(document)
}
pub fn resolve_item(
    store: &Store,
    project: &str,
    id: &str,
    kind: &str,
    secrets: &impl Secrets,
) -> Result<VaultItem, String> {
    let db = store.0.lock().map_err(|e| e.to_string())?;
    let vault = project_vault(&db, project, "Project vault", secrets)?;
    vault.items.into_iter().find(|i|i.id==id && i.kind==kind).ok_or("The linked Vault credential is missing or incompatible. Reassign it in connection settings.".into())
}
fn plain(value: String) -> SecretValue {
    SecretValue {
        value,
        ..Default::default()
    }
}
pub fn server_credentials(
    store: &Store,
    project: &str,
    connection: &mut crate::ssh::ServerConnection,
    secrets: &impl Secrets,
) -> Result<(), String> {
    let kind = match connection.auth.as_str() {
        "password" => "login",
        "key" => "privateKey",
        "agent" => "agent",
        _ => return Err("Unknown SSH authentication method".into()),
    };
    let item = if !connection.vault_item_id.is_empty() {
        Some(resolve_item(
            store,
            project,
            &connection.vault_item_id,
            kind,
            secrets,
        )?)
    } else {
        connection.credential_draft.clone()
    };
    if let Some(item) = item {
        if item.kind != kind {
            return Err("The Vault credential type does not match SSH authentication.".into());
        }
        connection.username = item.username;
        if kind == "login" {
            connection.password = plain(item.value);
        } else if kind == "privateKey" {
            connection.key_contents = item.value;
            connection.key_path = item.key_path;
            connection.passphrase = plain(item.passphrase);
        }
    }
    Ok(())
}
pub fn database_credentials(
    store: &Store,
    project: &str,
    connection: &mut crate::database::DatabaseConnection,
    secrets: &impl Secrets,
) -> Result<(), String> {
    if connection.engine == "sqlite" {
        return Ok(());
    }
    let item = if !connection.vault_item_id.is_empty() {
        Some(resolve_item(
            store,
            project,
            &connection.vault_item_id,
            "login",
            secrets,
        )?)
    } else {
        connection.credential_draft.clone()
    };
    if let Some(item) = item {
        if item.kind != "login" {
            return Err("Choose a Login item for database authentication.".into());
        }
        connection.username = item.username;
        connection.password = plain(item.value);
    }
    Ok(())
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CredentialUse {
    pub item_id: String,
    pub tool: String,
    pub connection_id: String,
    pub name: String,
}
pub fn usage(db: &Connection, project: &str) -> Result<Vec<CredentialUse>, String> {
    let mut uses = Vec::new();
    let servers = raw_tool(db, project, "servers")?.unwrap_or(json!({"connections":[]}));
    let databases = raw_tool(db, project, "database")?.unwrap_or(json!({"connections":[]}));
    let empty = vec![];
    for (tool, document) in [("Servers", &servers), ("Database", &databases)] {
        for c in document["connections"].as_array().unwrap_or(&empty) {
            if let Some(id) = c["vaultItemId"].as_str().filter(|s| !s.is_empty()) {
                uses.push(CredentialUse {
                    item_id: id.into(),
                    tool: tool.into(),
                    connection_id: c["id"].as_str().unwrap_or("").into(),
                    name: c["name"].as_str().unwrap_or("Unnamed connection").into(),
                });
            }
            if tool == "Database" {
                if let Some(server) = servers["connections"]
                    .as_array()
                    .unwrap_or(&empty)
                    .iter()
                    .find(|s| {
                        s["id"] == c["sshId"]
                            && s["vaultItemId"].as_str().is_some_and(|id| !id.is_empty())
                    })
                {
                    uses.push(CredentialUse {
                        item_id: server["vaultItemId"].as_str().unwrap().into(),
                        tool: "Database (SSH tunnel)".into(),
                        connection_id: c["id"].as_str().unwrap_or("").into(),
                        name: c["name"].as_str().unwrap_or("Unnamed connection").into(),
                    });
                }
            }
        }
    }
    Ok(uses)
}
pub fn check_vault_save(db: &Connection, doc: &VaultDocument) -> Result<(), String> {
    let is_project: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM projects WHERE id=?1)",
            [&doc.id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if is_project && doc.project_id != doc.id {
        return Err("Project vaults must remain attached to their project.".into());
    }
    let uses = usage(db, &doc.id)?;
    let missing: Vec<_> = uses
        .iter()
        .filter(|u| !doc.items.iter().any(|i| i.id == u.item_id))
        .collect();
    if !missing.is_empty() {
        return Err(format!("Cannot delete credentials still used by: {}. Reassign or remove those connections and Save first.",missing.iter().map(|u|format!("{} · {}",u.tool,u.name)).collect::<Vec<_>>().join(", ")));
    }
    for (tool, document) in [
        ("servers", raw_tool(db, &doc.id, "servers")?),
        ("database", raw_tool(db, &doc.id, "database")?),
    ] {
        if let Some(document) = document {
            for c in document["connections"].as_array().unwrap_or(&vec![]) {
                if let Some(id) = c["vaultItemId"].as_str().filter(|s| !s.is_empty()) {
                    if !doc
                        .items
                        .iter()
                        .any(|i| i.id == id && Some(i.kind.as_str()) == credential_kind(c, tool))
                    {
                        return Err(
                            "Cannot change the type of a credential used by a connection.".into(),
                        );
                    }
                }
            }
        }
    }
    for item in &doc.items {
        if item.kind == "privateKey" && !item.value.is_empty() {
            validate_key(&item.value)?;
        }
    }
    Ok(())
}
fn main_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Use Vault from the main window".into());
    }
    Ok(())
}
#[tauri::command]
pub fn project_credentials(
    window: WebviewWindow,
    store: State<'_, Store>,
    project_id: String,
) -> Result<Vec<VaultItem>, String> {
    main_window(&window)?;
    migrate_project(&store, &project_id, &Vault)?;
    let db = store.0.lock().map_err(|e| e.to_string())?;
    let mut doc = project_vault(&db, &project_id, "Project vault", &Vault)?;
    doc.items
        .retain(|i| ["login", "privateKey", "agent"].contains(&i.kind.as_str()));
    for i in &mut doc.items {
        i.value.clear();
        i.passphrase.clear();
    }
    Ok(doc.items)
}
#[tauri::command]
pub fn vault_usage(
    window: WebviewWindow,
    store: State<'_, Store>,
    id: String,
) -> Result<Vec<CredentialUse>, String> {
    main_window(&window)?;
    let db = store.0.lock().map_err(|e| e.to_string())?;
    usage(&db, &id)
}
#[tauri::command]
pub fn read_private_key_file(window: WebviewWindow, path: String) -> Result<String, String> {
    main_window(&window)?;
    read_key(&path)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn server(id: &str, auth: &str) -> Value {
        json!({"id":id,"name":format!("Server {id}"),"host":"localhost","port":22,"username":"deploy","auth":auth,"password":{"value":"legacy-password"},"keyPath":"/tmp/missing-octode-credential-fixture","passphrase":{"value":"legacy-passphrase"},"fingerprint":""})
    }
    fn database(id: &str, engine: &str) -> Value {
        json!({"id":id,"name":format!("Database {id}"),"host":"localhost","port":5432,"username":"db-user","password":{"value":"db-password"},"engine":engine,"database":"fixture","file":"","tls":"disable","readOnly":true,"sshId":"key"})
    }
    fn fixture() -> (
        Store,
        crate::projects::Project,
        crate::secrets::tests::Memory,
    ) {
        let store = Store::open(std::path::Path::new(":memory:")).unwrap();
        let project = store
            .create("Credentials fixture".into(), vec!["/tmp".into()])
            .unwrap();
        (store, project, crate::secrets::tests::Memory::default())
    }
    #[test]
    fn authentication_resolves_current_vault_values_and_supports_unsaved_new_credentials() {
        let (store, p, secrets) = fixture();
        let item = VaultItem {
            id: uuid::Uuid::new_v4().to_string(),
            kind: "login".into(),
            label: "Login".into(),
            username: "first-user".into(),
            value: "first-password".into(),
            ..Default::default()
        };
        let saved =
            save_tool(&store, &p.id, "servers", doc_to_tool(&item), None, &secrets).unwrap();
        let mut ssh: crate::ssh::ServerConnection =
            serde_json::from_value(saved["connections"][0].clone()).unwrap();
        server_credentials(&store, &p.id, &mut ssh, &secrets).unwrap();
        assert_eq!(ssh.username, "first-user");
        assert_eq!(ssh.password.value, "first-password");
        let mut db_config = database("db", "postgres");
        db_config["vaultItemId"] = item.id.clone().into();
        let mut db: crate::database::DatabaseConnection =
            serde_json::from_value(db_config).unwrap();
        database_credentials(&store, &p.id, &mut db, &secrets).unwrap();
        assert_eq!(db.username, "first-user");
        assert_eq!(db.password.value, "first-password");
        {
            let mut db = store.0.lock().unwrap();
            let tx = db.transaction().unwrap();
            let mut doc = project_vault(&tx, &p.id, &p.name, &secrets).unwrap();
            doc.items[0].username = "updated-user".into();
            doc.items[0].value = "updated-password".into();
            vaults::encrypt(&mut doc, &secrets).unwrap();
            vaults::write(&tx, &doc).unwrap();
            tx.commit().unwrap();
        }
        server_credentials(&store, &p.id, &mut ssh, &secrets).unwrap();
        database_credentials(&store, &p.id, &mut db, &secrets).unwrap();
        assert_eq!(ssh.username, "updated-user");
        assert_eq!(db.password.value, "updated-password");
        let key =
            russh::keys::PrivateKey::random(&mut rand::rng(), russh::keys::Algorithm::Ed25519)
                .unwrap()
                .to_openssh(russh::keys::ssh_key::LineEnding::LF)
                .unwrap()
                .to_string();
        let mut pending = server("pending", "key");
        pending["credentialDraft"] = json!({"id":uuid::Uuid::new_v4().to_string(),"kind":"privateKey","label":"Key","username":"key-user","value":key});
        let mut pending: crate::ssh::ServerConnection = serde_json::from_value(pending).unwrap();
        server_credentials(&store, &p.id, &mut pending, &secrets).unwrap();
        assert_eq!(pending.username, "key-user");
        assert!(russh::keys::decode_secret_key(&pending.key_contents, None).is_ok());
        assert_eq!(
            vaults::read_all(&store.0.lock().unwrap(), &secrets, true).unwrap()[0]
                .items
                .len(),
            1
        );
    }
    #[test]
    fn migration_covers_all_authentication_types_is_idempotent_and_keeps_missing_keys_repairable() {
        let (store, p, secrets) = fixture();
        let path =
            std::env::temp_dir().join(format!("octode-migrate-key-{}", uuid::Uuid::new_v4()));
        let key =
            russh::keys::PrivateKey::random(&mut rand::rng(), russh::keys::Algorithm::Ed25519)
                .unwrap()
                .to_openssh(russh::keys::ssh_key::LineEnding::CRLF)
                .unwrap()
                .to_string();
        std::fs::write(&path, &key).unwrap();
        let mut keyed = server("key", "key");
        keyed["keyPath"] = path.to_str().unwrap().into();
        store.save_tool(&p.id,"servers",&json!({"version":1,"connections":[server("password","password"),keyed,server("missing","key"),server("agent","agent")]})).unwrap();
        store.save_tool(&p.id,"database",&json!({"version":1,"connections":[database("postgres","postgres"),database("mysql","mysql"),database("sqlite","sqlite")],"queries":[]})).unwrap();
        migrate_project(&store, &p.id, &secrets).unwrap();
        let servers = store.load_tool(&p.id, "servers").unwrap().unwrap();
        let databases = store.load_tool(&p.id, "database").unwrap().unwrap();
        assert!(servers.to_string().find("legacy-password").is_none());
        assert!(servers.to_string().find("legacy-passphrase").is_none());
        assert_eq!(servers["connections"][0]["username"], "");
        let docs = vaults::read_all(&store.0.lock().unwrap(), &secrets, true).unwrap();
        assert_eq!(docs[0].items.len(), 6);
        let key_id = servers["connections"][1]["vaultItemId"].as_str().unwrap();
        let stored = resolve_item(&store, &p.id, key_id, "privateKey", &secrets).unwrap();
        assert_eq!(stored.value, key);
        assert_eq!(stored.passphrase, "legacy-passphrase");
        assert!(stored.key_path.is_empty());
        let missing = resolve_item(
            &store,
            &p.id,
            servers["connections"][2]["vaultItemId"].as_str().unwrap(),
            "privateKey",
            &secrets,
        )
        .unwrap();
        assert!(!missing.issue.is_empty());
        assert!(!missing.key_path.is_empty());
        assert!(databases["connections"][2].get("vaultItemId").is_none());
        migrate_project(&store, &p.id, &secrets).unwrap();
        assert_eq!(
            vaults::read_all(&store.0.lock().unwrap(), &secrets, true).unwrap(),
            docs
        );
        assert_eq!(
            usage(&store.0.lock().unwrap(), &p.id)
                .unwrap()
                .iter()
                .filter(|u| u.item_id == key_id)
                .count(),
            4
        );
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn new_items_and_references_save_atomically_reuse_stays_project_scoped_and_deletion_lists_users(
    ) {
        let (store, p, secrets) = fixture();
        let item = VaultItem {
            id: uuid::Uuid::new_v4().to_string(),
            kind: "login".into(),
            label: "Shared login".into(),
            username: "user".into(),
            value: "password".into(),
            ..Default::default()
        };
        let mut c = server("one", "password");
        c["credentialDraft"] = serde_json::to_value(&item).unwrap();
        let doc = json!({"version":1,"connections":[c]});
        let result = save_tool(
            &store,
            &p.id,
            "servers",
            doc.clone(),
            Some(&Value::Null),
            &secrets,
        )
        .unwrap();
        assert_eq!(result["connections"][0]["vaultItemId"], item.id);
        assert!(result["connections"][0].get("credentialDraft").is_none());
        assert_eq!(
            save_tool(&store, &p.id, "servers", doc, None, &secrets).unwrap(),
            result
        );
        let mut second = result["connections"][0].clone();
        second["id"] = "two".into();
        second["name"] = "Second host".into();
        save_tool(
            &store,
            &p.id,
            "servers",
            json!({"version":1,"connections":[result["connections"][0],second]}),
            Some(&result),
            &secrets,
        )
        .unwrap();
        let doc = vaults::read_all(&store.0.lock().unwrap(), &secrets, true)
            .unwrap()
            .remove(0);
        assert_eq!(doc.items.len(), 1);
        let mut deleted = doc.clone();
        deleted.items.clear();
        let error = check_vault_save(&store.0.lock().unwrap(), &deleted).unwrap_err();
        assert!(error.contains("Server one") && error.contains("Second host"));
        let other = store
            .create("Other project".into(), vec!["/tmp".into()])
            .unwrap();
        assert!(save_tool(&store, &other.id, "servers", result.clone(), None, &secrets).is_err());
        assert!(save_tool(
            &store,
            &p.id,
            "servers",
            doc_to_tool(&item),
            Some(&Value::Null),
            &secrets
        )
        .is_err());
        assert_eq!(
            vaults::read_all(&store.0.lock().unwrap(), &secrets, true).unwrap()[0],
            doc
        );
        // A failed settings insert rolls back the newly encrypted Vault revision too.
        store.0.lock().unwrap().execute_batch("CREATE TRIGGER fail_save BEFORE UPDATE ON tool_documents BEGIN SELECT RAISE(ABORT,'fixture failure'); END;").unwrap();
        let mut next = item.clone();
        next.id = uuid::Uuid::new_v4().to_string();
        assert!(save_tool(&store, &p.id, "servers", doc_to_tool(&next), None, &secrets).is_err());
        assert_eq!(
            vaults::read_all(&store.0.lock().unwrap(), &secrets, true).unwrap()[0],
            doc
        );
    }
    fn doc_to_tool(item: &VaultItem) -> Value {
        let mut c = server("new", "password");
        c["credentialDraft"] = serde_json::to_value(item).unwrap();
        json!({"version":1,"connections":[c]})
    }
    #[test]
    fn failed_migration_preserves_every_original_setting_and_can_retry_without_duplicates() {
        let (store, p, secrets) = fixture();
        let source = json!({"version":1,"connections":[server("one","password")]});
        store.save_tool(&p.id, "servers", &source).unwrap();
        store.0.lock().unwrap().execute_batch("CREATE TRIGGER fail_migrate BEFORE UPDATE ON tool_documents BEGIN SELECT RAISE(ABORT,'fixture failure'); END;").unwrap();
        assert!(migrate_project(&store, &p.id, &secrets).is_err());
        assert_eq!(store.load_tool(&p.id, "servers").unwrap().unwrap(), source);
        assert!(vaults::read_all(&store.0.lock().unwrap(), &secrets, true)
            .unwrap()
            .is_empty());
        store
            .0
            .lock()
            .unwrap()
            .execute_batch("DROP TRIGGER fail_migrate")
            .unwrap();
        migrate_project(&store, &p.id, &secrets).unwrap();
        assert_eq!(
            vaults::read_all(&store.0.lock().unwrap(), &secrets, true).unwrap()[0]
                .items
                .len(),
            1
        );
    }
}
