use rusqlite::{params, Connection};
use serde_json::Value;

use crate::settings::open_app_db;

use super::types::now_ms;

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

fn load_json_rows(conn: &Connection, table: &str, col: &str) -> Result<Vec<Value>, String> {
    let mut stmt = conn
        .prepare(&format!("SELECT {col} FROM {table} ORDER BY sort_order ASC, updated_at ASC"))
        .map_err(|e| format!("读取通信配置失败: {e}"))?;
    let rows = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|e| format!("读取通信配置失败: {e}"))?;
    let mut out = Vec::new();
    for r in rows {
        let raw = r.map_err(|e| format!("读取通信配置行失败: {e}"))?;
        if let Ok(v) = serde_json::from_str::<Value>(&raw) {
            out.push(v);
        }
    }
    Ok(out)
}

#[tauri::command]
pub fn comm_load_profiles() -> Result<Vec<Value>, String> {
    let conn = open_app_db()?;
    ensure_tables(&conn)?;
    load_json_rows(&conn, "comm_profiles", "config_json")
}

#[tauri::command]
pub fn comm_save_profiles(profiles: Vec<Value>) -> Result<(), String> {
    let mut conn = open_app_db()?;
    ensure_tables(&conn)?;
    let tx = conn.transaction().map_err(|e| format!("开启事务失败: {e}"))?;
    tx.execute("DELETE FROM comm_profiles", [])
        .map_err(|e| format!("清空通信配置失败: {e}"))?;
    let now = now_ms();
    for (i, item) in profiles.iter().enumerate() {
        let id = item.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        if id.is_empty() {
            continue;
        }
        let name = item.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let kind = item.get("kind").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let json = serde_json::to_string(item).map_err(|e| format!("序列化配置失败: {e}"))?;
        tx.execute(
            "INSERT INTO comm_profiles (id, name, kind, config_json, sort_order, owner_id, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, '', ?6)",
            params![id, name, kind, json, i as i64, now],
        )
        .map_err(|e| format!("保存通信配置失败: {e}"))?;
    }
    tx.commit().map_err(|e| format!("提交通信配置事务失败: {e}"))
}

#[tauri::command]
pub fn comm_load_commands() -> Result<Vec<Value>, String> {
    let conn = open_app_db()?;
    ensure_tables(&conn)?;
    load_json_rows(&conn, "comm_commands", "data_json")
}

#[tauri::command]
pub fn comm_save_commands(commands: Vec<Value>) -> Result<(), String> {
    let mut conn = open_app_db()?;
    ensure_tables(&conn)?;
    let tx = conn.transaction().map_err(|e| format!("开启事务失败: {e}"))?;
    tx.execute("DELETE FROM comm_commands", [])
        .map_err(|e| format!("清空指令库失败: {e}"))?;
    let now = now_ms();
    for (i, item) in commands.iter().enumerate() {
        let id = item.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        if id.is_empty() {
            continue;
        }
        let json = serde_json::to_string(item).map_err(|e| format!("序列化指令失败: {e}"))?;
        tx.execute(
            "INSERT INTO comm_commands (id, data_json, sort_order, updated_at) VALUES (?1, ?2, ?3, ?4)",
            params![id, json, i as i64, now],
        )
        .map_err(|e| format!("保存指令库失败: {e}"))?;
    }
    tx.commit().map_err(|e| format!("提交指令库事务失败: {e}"))
}
