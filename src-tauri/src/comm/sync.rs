//! 通信调试连接配置 + 指令库的端到端加密云同步。
//! 本地未登录 / 离线模式完全不调用；仅由用户主动同步（或云端模式下已缓存口令的自动同步）触发。

use std::collections::{BTreeMap, BTreeSet};

use reqwest::Method;
use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::Mutex;

use crate::account::{profiles::current_owner, request_json};
use crate::crypto::{local_decrypt, local_encrypt, seal, sync_key, unseal};
use crate::settings::{get_setting, open_app_db};

use super::types::now_ms;

const CONFLICT_PREFIX: &str = "COMM_SYNC_CONFLICT:";
const TOMBSTONE_TTL_MS: i64 = 180 * 24 * 60 * 60 * 1000;
const MAX_TOMBSTONES: usize = 5000;

static SYNC_LOCK: Mutex<()> = Mutex::const_new(());

type ItemMap = BTreeMap<String, Value>;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
struct CommSyncPayload {
    version: u32,
    profiles: ItemMap,
    commands: ItemMap,
    #[serde(default)]
    order: Vec<String>,
    #[serde(default)]
    cmd_order: Vec<String>,
    #[serde(default)]
    deleted: BTreeMap<String, i64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
struct SyncBase {
    profiles: ItemMap,
    commands: ItemMap,
}

#[derive(Deserialize, Debug)]
struct PullResp {
    #[serde(rename = "owner")]
    #[allow(dead_code)]
    owner: String,
    revision: String,
    blob: Option<String>,
}

#[derive(Deserialize)]
struct PushResp {
    #[allow(dead_code)]
    revision: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CommCloudSyncResult {
    pub profile_count: usize,
    pub command_count: usize,
    pub uploaded: bool,
}

/// 连接参与云端合并/冲突比较的规范形态：剥离本机串口号 comPort。
/// 云端快照也只存这个形态，避免 A 机 COM3、B 机 COM5 每次同步互相覆盖推挤。
fn canon_profile(v: &Value) -> Value {
    let mut obj = v.as_object().cloned().unwrap_or_default();
    obj.remove("comPort");
    Value::Object(obj)
}

fn canon_set(map: &ItemMap, strip_port: bool) -> ItemMap {
    if strip_port {
        map.iter().map(|(k, v)| (k.clone(), canon_profile(v))).collect()
    } else {
        map.clone()
    }
}

struct MergeOutcome {
    merged: ItemMap,
    conflicts: Vec<String>,
}

/// base / local / remote 三方合并。`label_prefix` 用于区分「连接」与「指令」冲突名。
fn merge_items(
    base: &ItemMap,
    local: &ItemMap,
    remote: &ItemMap,
    strip_port: bool,
    kind_label: &str,
) -> MergeOutcome {
    let bc_map = canon_set(base, strip_port);
    let lc_map = canon_set(local, strip_port);
    let rc_map = canon_set(remote, strip_port);

    let mut keys = BTreeSet::new();
    keys.extend(bc_map.keys().cloned());
    keys.extend(lc_map.keys().cloned());
    keys.extend(rc_map.keys().cloned());

    let mut merged = ItemMap::new();
    let mut conflicts = Vec::new();
    for k in keys {
        let b = bc_map.get(&k);
        let l = lc_map.get(&k);
        let r = rc_map.get(&k);
        let chosen: Option<Value> = if l == r || l == b {
            r.cloned()
        } else if r == b {
            l.cloned()
        } else {
            let name = local
                .get(&k)
                .or_else(|| remote.get(&k))
                .or_else(|| base.get(&k))
                .and_then(|v| v.get("name"))
                .and_then(|v| v.as_str())
                .unwrap_or(&k)
                .to_string();
            conflicts.push(format!("{kind_label}「{name}」"));
            None
        };
        match chosen {
            Some(v) => {
                merged.insert(k, v);
            }
            None if l.is_some() || b.is_some() || r.is_some() => {
                // 删除优先：不放进 merged，由上层写删除墓碑
            }
            None => {
                // 双方都无此条（仅 base 或墓碑残留）也维持删除
            }
        }
    }
    MergeOutcome { merged, conflicts }
}

/// 保留本地已存在连接的 comPort；云端新来的连接没有本机串口时用默认 COM1，交由用户本机选择。
fn apply_local_ports(merged: &mut ItemMap, local: &ItemMap) {
    for (id, val) in merged.iter_mut() {
        let local_port = local
            .get(id)
            .and_then(|v| v.get("comPort"))
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty());
        let port = local_port.unwrap_or("COM1").to_string();
        if let Some(obj) = val.as_object_mut() {
            obj.insert("comPort".to_string(), Value::String(port));
        }
    }
}

/// 根据合并结果维护删除墓碑：
/// - 仍存活条目清掉同 ID 旧墓碑（复活场景不会被其他设备误删）；
/// - 本次或任一端原本存在但合并后为删除的条目写入墓碑；
/// - 双方都无条目时保留原有墓碑（防第三台离线老设备复活已删项），并清理超期墓碑。
fn update_tombstones(
    merged: &ItemMap,
    base: &ItemMap,
    local: &ItemMap,
    remote: &ItemMap,
    prefix: &str,
    tombstones: &mut BTreeMap<String, i64>,
    now: i64,
) {
    let mut keys = BTreeSet::new();
    keys.extend(merged.keys().cloned());
    keys.extend(base.keys().cloned());
    keys.extend(local.keys().cloned());
    keys.extend(remote.keys().cloned());

    for id in keys {
        let tkey = format!("{prefix}{id}");
        if merged.contains_key(&id) {
            tombstones.remove(&tkey);
        } else if base.contains_key(&id) || local.contains_key(&id) || remote.contains_key(&id) {
            tombstones.entry(tkey).or_insert(now);
        }
    }
    tombstones.retain(|_, ts| now.saturating_sub(*ts) <= TOMBSTONE_TTL_MS);
    if tombstones.len() > MAX_TOMBSTONES {
        let mut by_age: Vec<(String, i64)> = tombstones.iter().map(|(k, v)| (k.clone(), *v)).collect();
        by_age.sort_by_key(|(_, ts)| *ts);
        let drop = tombstones.len() - MAX_TOMBSTONES;
        for (k, _) in by_age.into_iter().take(drop) {
            tombstones.remove(&k);
        }
    }
}

/// 本地原顺序优先保留；云端新下来的项按云端 order 追加；其余兜底按 id 排序。
fn merge_order(ids: &ItemMap, local_order: &[String], remote_order: &[String]) -> Vec<String> {
    let mut out = Vec::with_capacity(ids.len());
    let mut seen = BTreeSet::new();
    for k in local_order.iter().chain(remote_order.iter()) {
        if ids.contains_key(k) && seen.insert(k.clone()) {
            out.push(k.clone());
        }
    }
    let mut rest: Vec<String> = ids.keys().filter(|k| !seen.contains(*k)).cloned().collect();
    rest.sort();
    out.extend(rest);
    out
}

fn ensure_tables(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS comm_profiles (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL DEFAULT '',
            kind TEXT NOT NULL DEFAULT '',
            config_json TEXT NOT NULL,
            sort_order INTEGER NOT NULL DEFAULT 0,
            owner_id TEXT NOT NULL DEFAULT '',
            updated_at INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS comm_commands (
            id TEXT PRIMARY KEY,
            data_json TEXT NOT NULL,
            sort_order INTEGER NOT NULL DEFAULT 0,
            updated_at INTEGER NOT NULL DEFAULT 0
        );
        ",
    )
    .map_err(|e| format!("初始化通信配置表失败: {e}"))
}

struct LocalRows {
    profiles: ItemMap,
    commands: ItemMap,
    profile_order: Vec<String>,
    command_order: Vec<String>,
}

fn load_local_rows() -> Result<LocalRows, String> {
    let conn = open_app_db()?;
    ensure_tables(&conn)?;

    let read = |table: &str, col: &str| -> Result<(ItemMap, Vec<String>), String> {
        let mut stmt = conn
            .prepare(&format!("SELECT {col} FROM {table} ORDER BY sort_order ASC, updated_at ASC"))
            .map_err(|e| format!("读取本地通信数据失败: {e}"))?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| format!("读取本地通信数据失败: {e}"))?;
        let mut map = ItemMap::new();
        let mut order = Vec::new();
        for r in rows {
            let raw = r.map_err(|e| format!("读取本地通信数据行失败: {e}"))?;
            if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                if let Some(id) = v.get("id").and_then(|x| x.as_str()).map(|s| s.to_string()).filter(|s| !s.is_empty()) {
                    map.insert(id.clone(), v);
                    order.push(id);
                }
            }
        }
        Ok((map, order))
    };

    let (profiles, profile_order) = read("comm_profiles", "config_json")?;
    let (commands, command_order) = read("comm_commands", "data_json")?;
    Ok(LocalRows { profiles, commands, profile_order, command_order })
}

fn write_local_rows(
    profiles: &ItemMap,
    p_order: &[String],
    commands: &ItemMap,
    c_order: &[String],
) -> Result<(), String> {
    let mut conn = open_app_db()?;
    ensure_tables(&conn)?;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| format!("开启事务失败: {e}"))?;
    let now = now_ms();

    tx.execute("DELETE FROM comm_profiles", [])
        .map_err(|e| format!("清空通信配置失败: {e}"))?;
    for (i, id) in p_order.iter().enumerate() {
        if let Some(item) = profiles.get(id) {
            let name = item.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let kind = item.get("kind").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let json = serde_json::to_string(item).map_err(|e| format!("序列化配置失败: {e}"))?;
            tx.execute(
                "INSERT INTO comm_profiles (id, name, kind, config_json, sort_order, owner_id, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, '', ?6)",
                params![id, name, kind, json, i as i64, now],
            )
            .map_err(|e| format!("保存通信配置失败: {e}"))?;
        }
    }

    tx.execute("DELETE FROM comm_commands", [])
        .map_err(|e| format!("清空指令库失败: {e}"))?;
    for (i, id) in c_order.iter().enumerate() {
        if let Some(item) = commands.get(id) {
            let json = serde_json::to_string(item).map_err(|e| format!("序列化指令失败: {e}"))?;
            tx.execute(
                "INSERT INTO comm_commands (id, data_json, sort_order, updated_at) VALUES (?1, ?2, ?3, ?4)",
                params![id, json, i as i64, now],
            )
            .map_err(|e| format!("保存指令库失败: {e}"))?;
        }
    }

    tx.commit().map_err(|e| format!("提交事务失败: {e}"))
}

fn upsert_setting(key: &str, val: &str) -> Result<(), String> {
    let conn = open_app_db()?;
    conn.execute(
        "INSERT OR REPLACE INTO app_settings(key, value) VALUES (?1, ?2)",
        params![key, val],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn key_slot_name(owner: &str) -> String {
    format!("sync:v2:key:{owner}")
}

fn resolve_cached_key(owner: &str) -> Result<[u8; 32], String> {
    let wrapped = get_setting(&key_slot_name(owner))
        .ok_or("尚未设置同步口令，请先在账号中心「数据模式 → 连接加密同步」输入同步口令")?;
    let decrypted = local_decrypt(&wrapped)?;
    serde_json::from_str(&decrypted).map_err(|e| format!("同步密钥缓存损坏: {e}"))
}

async fn resolve_sync_key_async(owner: &str, passphrase: Option<String>) -> Result<[u8; 32], String> {
    match passphrase.filter(|s| !s.trim().is_empty()) {
        None => resolve_cached_key(owner),
        Some(secret) => {
            let owner_c = owner.to_string();
            let slot = key_slot_name(owner);
            tokio::task::spawn_blocking(move || -> Result<[u8; 32], String> {
                let pass = secret.trim();
                if pass.chars().count() < 12 {
                    return Err("同步口令至少 12 位".to_string());
                }
                let k = sync_key(&owner_c, pass);
                // 与数据库连接同步共用同一 key_slot 并缓存（本机主密钥保护），同时补齐 profile_sync 原先漏写的缓存
                let json = serde_json::to_string(&k).map_err(|e| e.to_string())?;
                let wrapped = local_encrypt(&json)?;
                upsert_setting(&slot, &wrapped)?;
                Ok(k)
            })
            .await
            .map_err(|e| e.to_string())?
        }
    }
}

fn friendly_cloud_error(e: String) -> String {
    if e.contains("404") || e.contains("非 JSON") {
        "当前云端服务尚未升级支持通信同步，请更新并重启 xboard-web 服务端后重试".to_string()
    } else {
        e
    }
}

async fn do_sync(
    token: &str,
    owner: &str,
    passphrase: Option<String>,
    strategy: &str,
) -> Result<CommCloudSyncResult, String> {
    let key = resolve_sync_key_async(owner, passphrase.clone()).await?;

    for attempt in 0..2 {
        let pull: PullResp = request_json(Method::GET, "/api/cloud/comm-sync/pull", Some(token), None)
            .await
            .map_err(friendly_cloud_error)?;

        let remote_payload: CommSyncPayload = match pull.blob.as_deref() {
            Some(blob) if !blob.trim().is_empty() => {
                let plain = unseal(&key, blob).map_err(|_| {
                    "无法解密云端通信数据：同步口令不一致或密文损坏（请确认两端使用同一同步口令）".to_string()
                })?;
                serde_json::from_str(&plain).map_err(|e| format!("云端通信快照格式无效: {e}"))?
            }
            _ => CommSyncPayload { version: 1, ..Default::default() },
        };

        let remote_profiles_clean: ItemMap = canon_set(&remote_payload.profiles, true);
        // 远端墓碑中标记删除的项即便还在远端 map 里也按已删除处理
        let mut remote_profiles = ItemMap::new();
        for (id, v) in &remote_profiles_clean {
            if !remote_payload.deleted.contains_key(&format!("p:{id}")) {
                remote_profiles.insert(id.clone(), v.clone());
            }
        }
        let mut remote_commands = ItemMap::new();
        for (id, v) in &remote_payload.commands {
            if !remote_payload.deleted.contains_key(&format!("c:{id}")) {
                remote_commands.insert(id.clone(), v.clone());
            }
        }

        let base: SyncBase = match get_setting(&format!("comm:sync:v2:base:{owner}")) {
            Some(raw) => {
                let dec = local_decrypt(&raw).unwrap_or_default();
                serde_json::from_str(&dec).unwrap_or_default()
            }
            None => SyncBase::default(),
        };

        let local = load_local_rows()?;

        let mut p_merge = merge_items(&base.profiles, &local.profiles, &remote_profiles, true, "连接");
        let mut c_merge = merge_items(&base.commands, &local.commands, &remote_commands, false, "指令");

        if strategy == "keep-local" || strategy == "keep-remote" {
            // 冲突项按用户选择的策略直接取本机或云端值（含本地删除）
            resolve_conflicts(&base.profiles, &local.profiles, &remote_profiles, true, &mut p_merge, strategy);
            resolve_conflicts(&base.commands, &local.commands, &remote_commands, false, &mut c_merge, strategy);
            p_merge.conflicts.clear();
            c_merge.conflicts.clear();
        } else if !p_merge.conflicts.is_empty() || !c_merge.conflicts.is_empty() {
            let mut all = p_merge.conflicts.clone();
            all.extend(c_merge.conflicts.iter().cloned());
            let preview: Vec<&str> = all.iter().map(|s| s.as_str()).take(12).collect();
            let more = if all.len() > 12 { format!(" 等 {} 项", all.len()) } else { String::new() };
            return Err(format!(
                "{CONFLICT_PREFIX}以下项在本机与云端都有修改或删除冲突：{}{}。请选择保留哪一端（另一端数据会被覆盖）。",
                preview.join("、"),
                more
            ));
        }

        let mut merged_profiles = p_merge.merged;
        apply_local_ports(&mut merged_profiles, &local.profiles);
        let merged_commands = c_merge.merged;

        let mut tombstones = remote_payload.deleted.clone();
        let now = now_ms();
        update_tombstones(&merged_profiles, &base.profiles, &local.profiles, &remote_profiles, "p:", &mut tombstones, now);
        update_tombstones(&merged_commands, &base.commands, &local.commands, &remote_commands, "c:", &mut tombstones, now);

        let p_order = merge_order(&merged_profiles, &local.profile_order, &remote_payload.order);
        let c_order = merge_order(&merged_commands, &local.command_order, &remote_payload.cmd_order);

        // 云端快照只存剥离 comPort 后的 profiles，保证多端不会互相改写端口
        let cloud_profiles: ItemMap = canon_set(&merged_profiles, true);

        // 只在本地行有实际变化时写 SQLite，避免无变化重写触发 store 的 deep watch 循环
        let local_p_cmp = canon_set(&local.profiles, true);
        let profiles_changed = local_p_cmp != cloud_profiles || local.profile_order != p_order;
        let commands_changed = local.commands != merged_commands || local.command_order != c_order;
        if profiles_changed || commands_changed {
            write_local_rows(&merged_profiles, &p_order, &merged_commands, &c_order)?;
        }

        let next_base = SyncBase { profiles: cloud_profiles.clone(), commands: merged_commands.clone() };
        let base_json = serde_json::to_string(&next_base).map_err(|e| e.to_string())?;
        let base_wrapped = local_encrypt(&base_json)?;
        upsert_setting(&format!("comm:sync:v2:base:{owner}"), &base_wrapped)?;

        let next_payload = CommSyncPayload {
            version: 1,
            profiles: cloud_profiles,
            commands: merged_commands.clone(),
            order: p_order,
            cmd_order: c_order,
            deleted: tombstones,
        };

        // 只有远端快照与合并结果实质不同（内容/顺序/墓碑）才上传，避免空转推挤
        let need_push = pull.blob.is_none() || remote_payload != next_payload;
        if need_push {
            let plain = serde_json::to_string(&next_payload).map_err(|e| e.to_string())?;
            let blob = seal(&key, &plain)?;
            let body = serde_json::json!({ "owner": owner, "revision": pull.revision, "blob": blob });
            let pushed: Result<PushResp, String> =
                request_json(Method::POST, "/api/cloud/comm-sync/push", Some(token), Some(body)).await;
            if let Err(e) = pushed {
                if e.contains("其他设备已更新") && attempt == 0 {
                    continue;
                }
                return Err(friendly_cloud_error(e));
            }
        }

        return Ok(CommCloudSyncResult {
            profile_count: merged_profiles.len(),
            command_count: merged_commands.len(),
            uploaded: need_push,
        });
    }

    Err("其他设备正在同步通信数据，请稍后重试".to_string())
}

/// 策略 'keep-local' / 'keep-remote' 时重算冲突项归属（merge_items 默认把冲突项先移出）。
fn resolve_conflicts(
    base: &ItemMap,
    local: &ItemMap,
    remote: &ItemMap,
    strip_port: bool,
    outcome: &mut MergeOutcome,
    strategy: &str,
) {
    let bc = canon_set(base, strip_port);
    let lc = canon_set(local, strip_port);
    let rc = canon_set(remote, strip_port);
    let mut keys = BTreeSet::new();
    keys.extend(bc.keys().cloned());
    keys.extend(lc.keys().cloned());
    keys.extend(rc.keys().cloned());
    for k in keys {
        let b = bc.get(&k);
        let l = lc.get(&k);
        let r = rc.get(&k);
        if (l != r) && (l != b) && (r != b) {
            let chosen = if strategy == "keep-local" { l } else { r };
            match chosen {
                Some(v) => {
                    outcome.merged.insert(k, v.clone());
                }
                None => {
                    outcome.merged.remove(&k);
                }
            }
        }
    }
}

#[tauri::command]
pub async fn comm_cloud_sync(
    token: String,
    owner: String,
    passphrase: Option<String>,
    strategy: Option<String>,
) -> Result<CommCloudSyncResult, String> {
    if token.trim().is_empty() || owner.trim().is_empty() || owner == "local" || owner != current_owner() {
        return Err("请先登录当前账号后使用通信云同步".to_string());
    }
    let _guard = SYNC_LOCK.lock().await;
    let strategy = strategy.unwrap_or_else(|| "merge".to_string());
    if !matches!(strategy.as_str(), "merge" | "keep-local" | "keep-remote") {
        return Err("未知的同步冲突处理策略".to_string());
    }
    do_sync(&token, &owner, passphrase, &strategy).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn p(id: &str, name: &str, host: &str, port: &str) -> Value {
        json!({ "id": id, "name": name, "host": host, "kind": "tcp", "comPort": port })
    }

    #[test]
    fn com_port_does_not_trigger_conflict_and_keeps_local_port() {
        // 两端只改了本机串口号：不判冲突，各自保留本机 comPort，远端端口不写进云端快照
        let base = ItemMap::from([("a".into(), p("a", "PLC", "192.168.1.10", "COM1"))]);
        let local = ItemMap::from([("a".into(), p("a", "PLC", "192.168.1.10", "COM3"))]);
        let remote = ItemMap::from([("a".into(), canon_profile(&p("a", "PLC", "192.168.1.10", "COM5")))]);
        let m = merge_items(&base, &local, &remote, true, "连接");
        assert!(m.conflicts.is_empty());
        let mut merged = m.merged;
        apply_local_ports(&mut merged, &local);
        assert_eq!(merged["a"]["comPort"], "COM3");
        let cloud = canon_set(&merged, true);
        assert!(cloud["a"].get("comPort").is_none());
    }

    #[test]
    fn three_way_merges_new_edit_and_delete_without_conflict() {
        let base = ItemMap::from([
            ("keep".into(), json!({"id":"keep","name":"A","v":1})),
            ("editLocal".into(), json!({"id":"editLocal","name":"B","v":1})),
            ("delRemote".into(), json!({"id":"delRemote","name":"C","v":1})),
        ]);
        let local = ItemMap::from([
            ("keep".into(), json!({"id":"keep","name":"A","v":1})),
            ("editLocal".into(), json!({"id":"editLocal","name":"B","v":2})),
            ("delRemote".into(), json!({"id":"delRemote","name":"C","v":1})),
            ("newLocal".into(), json!({"id":"newLocal","name":"L","v":1})),
        ]);
        let remote = ItemMap::from([
            ("keep".into(), json!({"id":"keep","name":"A","v":1})),
            ("editLocal".into(), json!({"id":"editLocal","name":"B","v":1})),
            ("newRemote".into(), json!({"id":"newRemote","name":"R","v":1})),
        ]);
        // delRemote 在远端被删除（remote map 移除并写墓碑）
        let mut tomb = BTreeMap::new();
        tomb.insert("c:delRemote".to_string(), now_ms());
        update_tombstones(&ItemMap::new(), &ItemMap::from([("delRemote".into(), json!({"id":"delRemote"}))]), &ItemMap::new(), &ItemMap::new(), "c:", &mut tomb, now_ms());
        assert!(tomb.contains_key("c:delRemote"));
        let m = merge_items(&base, &local, &remote, false, "指令");
        assert!(m.conflicts.is_empty());
        assert_eq!(m.merged.len(), 4);
        assert_eq!(m.merged["editLocal"]["v"], 2);
        assert!(m.merged.contains_key("newLocal"));
        assert!(m.merged.contains_key("newRemote"));
        assert!(!m.merged.contains_key("delRemote"));
    }

    #[test]
    fn conflict_requires_strategy_and_keep_local_remote_work() {
        let base = ItemMap::from([("x".into(), json!({"id":"x","name":"X","v":1}))]);
        let local = ItemMap::from([("x".into(), json!({"id":"x","name":"X","v":2}))]);
        let remote = ItemMap::from([("x".into(), json!({"id":"x","name":"X","v":3}))]);
        let mut m = merge_items(&base, &local, &remote, false, "连接");
        assert_eq!(m.conflicts.len(), 1);
        resolve_conflicts(&base, &local, &remote, false, &mut m, "keep-local");
        assert_eq!(m.merged["x"]["v"], 2);
        resolve_conflicts(&base, &local, &remote, false, &mut m, "keep-remote");
        assert_eq!(m.merged["x"]["v"], 3);
    }

    #[test]
    fn tombstones_survive_for_offline_third_device_and_clear_on_revive() {
        let mut tomb = BTreeMap::from([("p:old".to_string(), now_ms() - 1000)]);
        // 三端当前都没有 old，但墓碑必须继续保留，避免离线老设备下次同步复活
        update_tombstones(&ItemMap::new(), &ItemMap::new(), &ItemMap::new(), &ItemMap::new(), "p:", &mut tomb, now_ms());
        assert!(tomb.contains_key("p:old"));
        // 本地新建同 ID 条目并合并存活时，清除墓碑避免互相误删
        let merged = ItemMap::from([("old".into(), json!({"id":"old"}))]);
        update_tombstones(&merged, &ItemMap::new(), &merged, &ItemMap::new(), "p:", &mut tomb, now_ms());
        assert!(!tomb.contains_key("p:old"));
    }

    #[test]
    fn order_keeps_local_and_appends_remote_new() {
        let ids = ItemMap::from([
            ("a".into(), json!({})),
            ("b".into(), json!({})),
            ("c".into(), json!({})),
            ("d".into(), json!({})),
        ]);
        let order = merge_order(&ids, &["b".into(), "a".into()], &["c".into(), "d".into()]);
        assert_eq!(order, vec!["b", "a", "c", "d"]);
    }
}
