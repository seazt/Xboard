use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::{Deserialize, Serialize};

pub fn b64_encode(bytes: &[u8]) -> String {
    STANDARD.encode(bytes)
}

pub fn b64_decode(s: &str) -> Result<Vec<u8>, String> {
    STANDARD
        .decode(s.trim())
        .map_err(|e| format!("Base64 数据无效: {e}"))
}

pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn default_com() -> String { "COM1".into() }
fn default_baud() -> u32 { 115200 }
fn default_data_bits() -> u8 { 8 }
fn default_stop_bits() -> u8 { 1 }
fn default_parity() -> String { "none".into() }
fn default_flow() -> String { "none".into() }
fn default_local_host() -> String { "0.0.0.0".into() }
fn default_reconnect_ms() -> u64 { 3000 }
fn default_timeout_ms() -> u64 { 5000 }
fn default_max_clients() -> usize { 32 }
fn default_true() -> bool { true }

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommProfileConfig {
    pub id: String,
    #[allow(dead_code)]
    pub name: String,
    pub kind: String,
    pub protocol: String,
    #[serde(default = "default_com")]
    pub com_port: String,
    #[serde(default = "default_baud")]
    pub baud: u32,
    #[serde(default = "default_data_bits")]
    pub data_bits: u8,
    #[serde(default = "default_stop_bits")]
    pub stop_bits: u8,
    #[serde(default = "default_parity")]
    pub parity: String,
    #[serde(default = "default_flow")]
    pub flow_control: String,
    #[serde(default = "default_true")]
    pub dtr: bool,
    #[serde(default)]
    pub rts: bool,
    #[serde(default)]
    pub remote_host: String,
    #[serde(default)]
    pub remote_port: u16,
    #[serde(default = "default_local_host")]
    pub local_host: String,
    #[serde(default)]
    pub local_port: u16,
    #[serde(default)]
    pub auto_reconnect: bool,
    #[serde(default = "default_reconnect_ms")]
    pub reconnect_ms: u64,
    #[serde(default = "default_timeout_ms")]
    pub timeout_ms: u64,
    #[serde(default = "default_max_clients")]
    pub max_clients: usize,
    #[allow(dead_code)]
    #[serde(default = "default_unit_id")]
    pub unit_id: u8,
}

fn default_unit_id() -> u8 { 1 }

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FramePayload {
    pub dir: String,
    pub bytes_base64: String,
    pub time: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub peer_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub peer_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary_override: Option<String>,
}

impl FramePayload {
    pub fn data(dir: &str, bytes: &[u8]) -> Self {
        Self {
            dir: dir.to_string(),
            bytes_base64: b64_encode(bytes),
            time: now_ms(),
            peer_label: None,
            peer_key: None,
            summary_override: None,
        }
    }

    pub fn sys(text: impl Into<String>) -> Self {
        Self {
            dir: "sys".to_string(),
            bytes_base64: String::new(),
            time: now_ms(),
            peer_label: None,
            peer_key: None,
            summary_override: Some(text.into()),
        }
    }

    pub fn with_peer(mut self, label: Option<String>, key: Option<String>) -> Self {
        self.peer_label = label;
        self.peer_key = key;
        self
    }

    pub fn with_summary(mut self, summary: Option<String>) -> Self {
        if summary.is_some() {
            self.summary_override = summary;
        }
        self
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchEvent {
    pub profile_id: String,
    pub conn_id: String,
    pub items: Vec<FramePayload>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StateEvent {
    pub profile_id: String,
    pub conn_id: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientInfo {
    pub id: String,
    pub ip: String,
    pub port: u16,
    pub note: String,
    pub connected_at: i64,
    pub rx_bytes: u64,
    pub tx_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientsEvent {
    pub profile_id: String,
    pub conn_id: String,
    pub clients: Vec<ClientInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SerialPortInfoDto {
    pub name: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectResp {
    pub conn_id: String,
    pub local_address: Option<String>,
}

pub fn friendly_error(raw: &str) -> String {
    let s = raw.to_lowercase();
    if s.contains("access is denied") || s.contains("permission denied") || s.contains("os error 5") {
        return "端口被其他程序占用或权限不足，请关闭串口助手/其他连接后再试".into();
    }
    if s.contains("10048") || s.contains("address in use") || s.contains("only one usage") {
        return "本地监听端口已被占用，请更换本地端口后重试".into();
    }
    if s.contains("10061") || s.contains("connection refused") || s.contains("os error 111") {
        return "目标端口拒绝连接，请确认远端服务已启动且端口正确".into();
    }
    if s.contains("10060") || s.contains("timed out") || s.contains("os error 11001") && s.contains("timed out") {
        return "连接超时，请检查目标 IP、网络连通性或防火墙设置".into();
    }
    if s.contains("11001") || s.contains("no such host") || s.contains("failed to lookup") {
        return "无法解析目标主机名，请检查 IP 或域名是否填写正确".into();
    }
    if s.contains("file not found")
        || s.contains("cannot find the file")
        || s.contains("cannot find the path")
        || s.contains("system cannot find")
        || s.contains("1167")
        || s.contains("os error 2")
    {
        return "串口不存在或 USB 设备已被拔出，请检查串口号".into();
    }
    raw.to_string()
}
