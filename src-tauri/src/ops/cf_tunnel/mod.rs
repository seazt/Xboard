mod builtin;
mod process;

use crate::settings::{app_data_dir, open_app_db};
use builtin::DomainOption;
use process::{ensure_cloudflared_binary, init_cloudflared_binary, CloudflaredManager};
use reqwest::Method;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TunnelStatus {
    Stopped,
    Starting,
    Running,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PublicTunnel {
    pub id: String,
    pub name: String,
    pub tunnel_id: String,
    pub local_port: u16,
    pub subdomain: String,
    pub hostname: String,
    pub status: TunnelStatus,
    pub created_at: String,
    pub dns_record_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreatePublicTunnelRequest {
    pub name: String,
    pub local_port: u16,
    pub subdomain: String,
    #[serde(default)]
    pub domain_config_id: Option<u64>,
}

#[derive(Debug, Deserialize)]
pub struct UpdatePublicTunnelRequest {
    pub name: String,
    pub local_port: u16,
    pub subdomain: String,
    #[serde(default)]
    pub domain_config_id: Option<u64>,
}

fn ensure_table() -> Result<(), String> {
    let conn = open_app_db()?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS cf_tunnels (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            tunnel_id TEXT NOT NULL,
            local_port INTEGER NOT NULL,
            subdomain TEXT NOT NULL,
            hostname TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'stopped',
            dns_record_id TEXT,
            config_path TEXT NOT NULL DEFAULT '',
            credentials_path TEXT NOT NULL DEFAULT '',
            credentials_json TEXT,
            created_at TEXT NOT NULL
        );",
    )
    .map_err(|e| format!("初始化穿透表失败: {e}"))?;
    Ok(())
}

fn user_facing(err: &str) -> String {
    let lower = err.to_lowercase();
    if lower.contains("未找到") && (lower.contains("cloudflared") || lower.contains("隧道核心")) {
        return "正在准备隧道核心，请稍后重试".into();
    }
    err.to_string()
}

/// 读取当前云账号登录令牌（前端登录后保存在本机保险库 `cloud_token`）
/// 未登录时返回 None：客户端会携带本机设备标识，使用服务端提供的免费版 1 条额度
fn cloud_token() -> Option<String> {
    crate::crypto::vault_get("cloud_token".to_string())
        .ok()
        .flatten()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// 服务端 `/api/cloud/tunnel/*` 返回的穿透记录
#[derive(Debug, Deserialize)]
struct CloudTunnelResponse {
    id: String,
    name: String,
    tunnel_id: String,
    local_port: u16,
    subdomain: String,
    hostname: String,
    #[serde(default)]
    dns_record_id: Option<String>,
    #[serde(default)]
    created_at: String,
    credentials_json: String,
}

fn tunnel_dir(id: &str) -> PathBuf {
    app_data_dir().join("tunnels").join(id)
}

fn write_tunnel_files(
    id: &str,
    tunnel_id: &str,
    hostname: &str,
    local_port: u16,
    credentials_json: &str,
) -> Result<(PathBuf, PathBuf), String> {
    let dir = tunnel_dir(id);
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建隧道目录失败: {e}"))?;
    let credentials_path = dir.join("credentials.json");
    let config_path = dir.join("config.yml");
    std::fs::write(&credentials_path, credentials_json)
        .map_err(|e| format!("写入凭证失败: {e}"))?;
    let config = format!(
        "tunnel: {tunnel_id}\ncredentials-file: \"{}\"\ningress:\n  - hostname: {hostname}\n    service: http://localhost:{local_port}\n  - service: http_status:404\n",
        credentials_path.to_string_lossy().replace('\\', "/")
    );
    std::fs::write(&config_path, config).map_err(|e| format!("写入配置失败: {e}"))?;
    Ok((config_path, credentials_path))
}

fn status_from_db(value: &str) -> TunnelStatus {
    match value {
        "running" => TunnelStatus::Running,
        "starting" => TunnelStatus::Starting,
        "error" => TunnelStatus::Error,
        _ => TunnelStatus::Stopped,
    }
}

struct TunnelRow {
    tunnel: PublicTunnel,
    config_path: String,
    credentials_path: String,
    credentials_json: Option<String>,
}

fn map_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<TunnelRow> {
    Ok(TunnelRow {
        tunnel: PublicTunnel {
            id: row.get(0)?,
            name: row.get(1)?,
            tunnel_id: row.get(2)?,
            local_port: row.get::<_, i64>(3)? as u16,
            subdomain: row.get(4)?,
            hostname: row.get(5)?,
            status: status_from_db(&row.get::<_, String>(6)?),
            created_at: row.get(11)?,
            dns_record_id: row.get(7)?,
            last_error: None,
        },
        config_path: row.get(8)?,
        credentials_path: row.get(9)?,
        credentials_json: row.get(10)?,
    })
}

fn get_row(id: &str) -> Result<TunnelRow, String> {
    ensure_table()?;
    let conn = open_app_db()?;
    conn.query_row(
        "SELECT id, name, tunnel_id, local_port, subdomain, hostname, status, dns_record_id, config_path, credentials_path, credentials_json, created_at
         FROM cf_tunnels WHERE id = ?1",
        params![id],
        map_row,
    )
    .map_err(|_| format!("隧道不存在: {id}"))
}

fn save_row(row: &TunnelRow) -> Result<(), String> {
    ensure_table()?;
    let conn = open_app_db()?;
    let status = match row.tunnel.status {
        TunnelStatus::Running => "running",
        TunnelStatus::Starting => "starting",
        TunnelStatus::Error => "error",
        TunnelStatus::Stopped => "stopped",
    };
    conn.execute(
        "INSERT INTO cf_tunnels (id, name, tunnel_id, local_port, subdomain, hostname, status, dns_record_id, config_path, credentials_path, credentials_json, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
         ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            tunnel_id = excluded.tunnel_id,
            local_port = excluded.local_port,
            subdomain = excluded.subdomain,
            hostname = excluded.hostname,
            status = excluded.status,
            dns_record_id = excluded.dns_record_id,
            config_path = excluded.config_path,
            credentials_path = excluded.credentials_path,
            credentials_json = excluded.credentials_json",
        params![
            row.tunnel.id,
            row.tunnel.name,
            row.tunnel.tunnel_id,
            row.tunnel.local_port as i64,
            row.tunnel.subdomain,
            row.tunnel.hostname,
            status,
            row.tunnel.dns_record_id,
            row.config_path,
            row.credentials_path,
            row.credentials_json,
            row.tunnel.created_at,
        ],
    )
    .map_err(|e| format!("保存隧道失败: {e}"))?;
    Ok(())
}

fn update_status(id: &str, status: TunnelStatus) -> Result<(), String> {
    let conn = open_app_db()?;
    let text = match status {
        TunnelStatus::Running => "running",
        TunnelStatus::Starting => "starting",
        TunnelStatus::Error => "error",
        TunnelStatus::Stopped => "stopped",
    };
    conn.execute(
        "UPDATE cf_tunnels SET status = ?1 WHERE id = ?2",
        params![text, id],
    )
    .map_err(|e| format!("更新状态失败: {e}"))?;
    Ok(())
}

fn apply_runtime_status(row: &mut TunnelRow) {
    let path = PathBuf::from(&row.config_path);
    if CloudflaredManager::global().probe_running(&row.tunnel.id, &path) {
        row.tunnel.status = TunnelStatus::Running;
    } else if matches!(row.tunnel.status, TunnelStatus::Running | TunnelStatus::Starting) {
        row.tunnel.status = TunnelStatus::Stopped;
    }
}

#[tauri::command]
pub async fn cf_tunnel_list_domains() -> Result<Vec<DomainOption>, String> {
    builtin::list_domain_options().await
}

#[tauri::command]
pub async fn cf_tunnel_ensure_binary() -> Result<String, String> {
    let path = ensure_cloudflared_binary()
        .await
        .map_err(|e| user_facing(&e))?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn cf_tunnel_list() -> Result<Vec<PublicTunnel>, String> {
    tokio::task::spawn_blocking(move || {
        ensure_table()?;
        let conn = open_app_db()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, tunnel_id, local_port, subdomain, hostname, status, dns_record_id, config_path, credentials_path, credentials_json, created_at
                 FROM cf_tunnels ORDER BY created_at DESC",
            )
            .map_err(|e| format!("读取隧道失败: {e}"))?;
        let rows = stmt
            .query_map([], map_row)
            .map_err(|e| format!("读取隧道失败: {e}"))?;
        let mut list = Vec::new();
        for row in rows.flatten() {
            let mut row = row;
            apply_runtime_status(&mut row);
            list.push(row.tunnel);
        }
        Ok(list)
    })
    .await
    .map_err(|e| format!("读取隧道任务异常: {e}"))?
}

#[tauri::command]
pub async fn cf_tunnel_create(request: CreatePublicTunnelRequest) -> Result<PublicTunnel, String> {
    ensure_table()?;
    let name = request.name.trim().to_string();
    let subdomain = request.subdomain.trim().to_lowercase();
    if name.is_empty() {
        return Err("请填写隧道名称".into());
    }
    if subdomain.is_empty() {
        return Err("请填写子域名".into());
    }
    if request.local_port == 0 {
        return Err("请填写有效的本地端口".into());
    }

    let conn = open_app_db()?;
    let name_taken: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM cf_tunnels WHERE name = ?1",
            params![name],
            |r| r.get(0),
        )
        .unwrap_or(0);
    if name_taken > 0 {
        return Err(format!("隧道名称「{name}」已存在"));
    }
    let sub_taken: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM cf_tunnels WHERE subdomain = ?1",
            params![subdomain],
            |r| r.get(0),
        )
        .unwrap_or(0);
    if sub_taken > 0 {
        return Err(format!("子域名「{subdomain}」已被占用"));
    }
    drop(conn);

    let token = cloud_token();
    let payload = serde_json::json!({
        "name": name,
        "local_port": request.local_port,
        "subdomain": subdomain,
        "domain_config_id": request.domain_config_id,
    });
    // Cloudflare 隧道与 DNS 解析由服务端代为创建，客户端只拿到本条隧道的运行凭证
    let created: CloudTunnelResponse = crate::account::request_json(
        Method::POST,
        "/api/cloud/tunnel/create",
        token.as_deref(),
        Some(payload),
    )
    .await?;

    let (config_path, credentials_path) = write_tunnel_files(
        &created.id,
        &created.tunnel_id,
        &created.hostname,
        created.local_port,
        &created.credentials_json,
    )?;
    let created_at = if created.created_at.trim().is_empty() {
        chrono::Utc::now().to_rfc3339()
    } else {
        created.created_at.clone()
    };
    let row = TunnelRow {
        tunnel: PublicTunnel {
            id: created.id.clone(),
            name: created.name,
            tunnel_id: created.tunnel_id,
            local_port: created.local_port,
            subdomain: created.subdomain,
            hostname: created.hostname,
            status: TunnelStatus::Stopped,
            created_at,
            dns_record_id: created.dns_record_id,
            last_error: None,
        },
        config_path: config_path.to_string_lossy().to_string(),
        credentials_path: credentials_path.to_string_lossy().to_string(),
        credentials_json: Some(created.credentials_json),
    };
    save_row(&row)?;
    Ok(row.tunnel)
}

fn restore_files(row: &mut TunnelRow) -> Result<PathBuf, String> {
    let config_path = PathBuf::from(&row.config_path);
    if !row.config_path.is_empty() && config_path.exists() {
        return Ok(config_path);
    }
    let Some(creds_json) = row.credentials_json.clone() else {
        return Err("隧道配置丢失，请删除后重新创建".into());
    };
    let (config_path, credentials_path) = write_tunnel_files(
        &row.tunnel.id,
        &row.tunnel.tunnel_id,
        &row.tunnel.hostname,
        row.tunnel.local_port,
        &creds_json,
    )?;
    row.config_path = config_path.to_string_lossy().to_string();
    row.credentials_path = credentials_path.to_string_lossy().to_string();
    save_row(row)?;
    Ok(config_path)
}

#[tauri::command]
pub async fn cf_tunnel_start(app: AppHandle, id: String) -> Result<PublicTunnel, String> {
    let _ = ensure_cloudflared_binary()
        .await
        .map_err(|e| user_facing(&e))?;
    let mut row = get_row(&id)?;
    let config_path = restore_files(&mut row)?;
    update_status(&id, TunnelStatus::Starting)?;
    let start_id = id.clone();
    let start_app = app.clone();
    let start_res = tokio::task::spawn_blocking(move || {
        CloudflaredManager::global().start(start_app, &start_id, &config_path)
    })
    .await
    .map_err(|e| format!("启动隧道任务失败: {e}"))?;
    match start_res {
        Ok(()) => {
            update_status(&id, TunnelStatus::Running)?;
            row.tunnel.status = TunnelStatus::Running;
            Ok(row.tunnel)
        }
        Err(e) => {
            update_status(&id, TunnelStatus::Error)?;
            row.tunnel.status = TunnelStatus::Error;
            let msg = user_facing(&e);
            row.tunnel.last_error = Some(msg.clone());
            Err(msg)
        }
    }
}

#[tauri::command]
pub async fn cf_tunnel_stats(id: String) -> Result<process::TunnelStats, String> {
    let row = get_row(&id)?;
    let config_path = PathBuf::from(&row.config_path);
    let mgr = CloudflaredManager::global();
    if !mgr.probe_running(&id, &config_path) {
        return Ok(process::TunnelStats::default());
    }
    let Some(port) = mgr.metrics_port(&id, &config_path) else {
        return Ok(process::TunnelStats {
            running: true,
            ..Default::default()
        });
    };
    match process::fetch_tunnel_stats(port).await {
        Ok(stats) => Ok(stats),
        Err(_) => Ok(process::TunnelStats {
            running: true,
            ..Default::default()
        }),
    }
}

#[tauri::command]
pub async fn cf_tunnel_stop(id: String) -> Result<PublicTunnel, String> {
    tokio::task::spawn_blocking(move || {
        let mut row = get_row(&id)?;
        let path = PathBuf::from(&row.config_path);
        CloudflaredManager::global().stop(&id, &path)?;
        update_status(&id, TunnelStatus::Stopped)?;
        row.tunnel.status = TunnelStatus::Stopped;
        Ok(row.tunnel)
    })
    .await
    .map_err(|e| format!("停止隧道任务异常: {e}"))?
}

#[tauri::command]
pub async fn cf_tunnel_update(
    id: String,
    request: UpdatePublicTunnelRequest,
) -> Result<PublicTunnel, String> {
    let mut row = get_row(&id)?;
    if CloudflaredManager::global().is_running(&id) {
        return Err("请先停止隧道后再编辑".into());
    }
    let name = request.name.trim().to_string();
    let subdomain = request.subdomain.trim().to_lowercase();
    if name.is_empty() || subdomain.is_empty() || request.local_port == 0 {
        return Err("请填写完整的隧道信息".into());
    }

    let token = cloud_token();
    let payload = serde_json::json!({
        "name": name,
        "local_port": request.local_port,
        "subdomain": subdomain,
        "domain_config_id": request.domain_config_id,
    });
    // 子域名/域名变更引起的 DNS 解析增删同样由服务端完成
    let updated: CloudTunnelResponse = crate::account::request_json(
        Method::PUT,
        &format!("/api/cloud/tunnel/{id}"),
        token.as_deref(),
        Some(payload),
    )
    .await?;

    let (config_path, credentials_path) = write_tunnel_files(
        &row.tunnel.id,
        &row.tunnel.tunnel_id,
        &updated.hostname,
        updated.local_port,
        &updated.credentials_json,
    )?;
    row.tunnel.name = updated.name;
    row.tunnel.local_port = updated.local_port;
    row.tunnel.subdomain = updated.subdomain;
    row.tunnel.hostname = updated.hostname;
    row.tunnel.dns_record_id = updated.dns_record_id;
    row.config_path = config_path.to_string_lossy().to_string();
    row.credentials_path = credentials_path.to_string_lossy().to_string();
    row.credentials_json = Some(updated.credentials_json);
    save_row(&row)?;
    Ok(row.tunnel)
}

#[tauri::command]
pub async fn cf_tunnel_delete(id: String) -> Result<(), String> {
    let row = get_row(&id)?;
    let path = PathBuf::from(&row.config_path);
    let _ = CloudflaredManager::global().stop(&id, &path);
    let token = cloud_token();
    let remote: Result<serde_json::Value, String> = crate::account::request_json(
        Method::DELETE,
        &format!("/api/cloud/tunnel/{id}"),
        token.as_deref(),
        None,
    )
    .await;
    // 服务端记录已不存在时仍允许清理本地残留
    if let Err(err) = remote {
        if !err.contains("不存在") {
            return Err(err);
        }
    }
    let _ = std::fs::remove_dir_all(tunnel_dir(&id));
    let conn = open_app_db()?;
    conn.execute("DELETE FROM cf_tunnels WHERE id = ?1", params![id])
        .map_err(|e| format!("删除失败: {e}"))?;
    Ok(())
}

pub fn init_on_startup(app: &AppHandle) {
    let resource_name = if cfg!(windows) {
        "cloudflared.exe"
    } else {
        "cloudflared"
    };
    let mut candidates = Vec::new();
    for rel in [resource_name, &format!("resources/{resource_name}")] {
        if let Ok(path) = app.path().resolve(rel, BaseDirectory::Resource) {
            candidates.push(path);
        }
    }
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join(resource_name),
    );
    tauri::async_runtime::spawn(async move {
        init_cloudflared_binary(candidates);
    });
}

pub fn shutdown_on_exit() {
    CloudflaredManager::global().stop_all();
}
