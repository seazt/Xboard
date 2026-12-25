use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use rumqttc::v5::mqttbytes::QoS as V5Qos;
use rumqttc::v5::mqttbytes::v5::{ConnectReturnCode as V5ConnCode, Packet as V5Packet};
use rumqttc::v5::{AsyncClient as V5Client, Event as V5Event, EventLoop as V5EventLoop, MqttOptions as V5Options};
use rumqttc::{
    AsyncClient as V3Client, ConnectReturnCode as V3ConnCode, Event as V3Event, EventLoop as V3EventLoop,
    MqttOptions as V3Options, Packet as V3Packet, QoS as V3Qos, TlsConfiguration, Transport,
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tokio::sync::oneshot;
use tokio::task::JoinHandle;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MqttConnectReq {
    pub profile_id: String,
    pub host: String,
    pub port: u16,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default = "default_version")]
    pub version: String,
    #[serde(default = "default_protocol")]
    pub protocol: String,
    #[serde(default)]
    pub ws_path: String,
    #[serde(default)]
    pub client_id: String,
    #[serde(default = "default_keep_alive")]
    pub keep_alive: u64,
    #[serde(default = "default_clean_session")]
    pub clean_session: bool,
}

fn default_version() -> String {
    "3.1.1".into()
}
fn default_protocol() -> String {
    "mqtt".into()
}
fn default_keep_alive() -> u64 {
    60
}
fn default_clean_session() -> bool {
    true
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MqttStateEvent {
    pub profile_id: String,
    pub status: String,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MqttMessageEvent {
    pub profile_id: String,
    pub topic: String,
    pub payload_base64: String,
    pub qos: u8,
    pub retain: bool,
    pub time: i64,
}

#[derive(Clone)]
enum MqttClient {
    V3(V3Client),
    V5(V5Client),
}

impl MqttClient {
    async fn subscribe(&self, topic: &str, qos: u8) -> Result<(), String> {
        match self {
            MqttClient::V3(c) => c.subscribe(topic, v3_qos(qos)).await.map_err(|e| e.to_string()),
            MqttClient::V5(c) => c.subscribe(topic, v5_qos(qos)).await.map_err(|e| e.to_string()),
        }
    }

    async fn unsubscribe(&self, topic: &str) -> Result<(), String> {
        match self {
            MqttClient::V3(c) => c.unsubscribe(topic).await.map_err(|e| e.to_string()),
            MqttClient::V5(c) => c.unsubscribe(topic).await.map_err(|e| e.to_string()),
        }
    }

    async fn publish(&self, topic: &str, qos: u8, retain: bool, payload: Vec<u8>) -> Result<(), String> {
        match self {
            MqttClient::V3(c) => c
                .publish(topic, v3_qos(qos), retain, payload)
                .await
                .map_err(|e| e.to_string()),
            MqttClient::V5(c) => c
                .publish(topic, v5_qos(qos), retain, payload)
                .await
                .map_err(|e| e.to_string()),
        }
    }

    async fn disconnect(&self) {
        match self {
            MqttClient::V3(c) => {
                let _ = tokio::time::timeout(Duration::from_secs(2), c.disconnect()).await;
            }
            MqttClient::V5(c) => {
                let _ = tokio::time::timeout(Duration::from_secs(2), c.disconnect()).await;
            }
        }
    }
}

struct RunningSession {
    client: MqttClient,
    task: JoinHandle<()>,
    stop: Arc<AtomicBool>,
    subs: Arc<Mutex<HashMap<String, u8>>>,
}

#[derive(Default)]
pub struct MqttManager {
    inner: Mutex<HashMap<String, RunningSession>>,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn v3_qos(q: u8) -> V3Qos {
    match q {
        1 => V3Qos::AtLeastOnce,
        2 => V3Qos::ExactlyOnce,
        _ => V3Qos::AtMostOnce,
    }
}

fn v5_qos(q: u8) -> V5Qos {
    match q {
        1 => V5Qos::AtLeastOnce,
        2 => V5Qos::ExactlyOnce,
        _ => V5Qos::AtMostOnce,
    }
}

fn v3_qos_num(q: V3Qos) -> u8 {
    match q {
        V3Qos::AtLeastOnce => 1,
        V3Qos::ExactlyOnce => 2,
        _ => 0,
    }
}

fn v5_qos_num(q: V5Qos) -> u8 {
    match q {
        V5Qos::AtLeastOnce => 1,
        V5Qos::ExactlyOnce => 2,
        _ => 0,
    }
}

fn tls_client_config() -> Result<rustls::ClientConfig, String> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let mut roots = rustls::RootCertStore::empty();
    let certs = rustls_native_certs::load_native_certs().certs;
    for cert in certs {
        roots.add(cert).map_err(|e| format!("根证书解析失败：{e}"))?;
    }
    let config = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| format!("TLS 协议版本配置失败：{e}"))?
        .with_root_certificates(roots)
        .with_no_client_auth();
    Ok(config)
}

fn tls_transport() -> Result<Transport, String> {
    Ok(Transport::tls_with_config(TlsConfiguration::Rustls(Arc::new(tls_client_config()?))))
}

fn build_transport(protocol: &str) -> Result<Transport, String> {
    match protocol {
        "mqtts" => tls_transport(),
        "ws" => Ok(Transport::ws()),
        "wss" => Ok(Transport::wss_with_config(TlsConfiguration::Rustls(Arc::new(
            tls_client_config()?,
        )))),
        _ => Ok(Transport::tcp()),
    }
}

fn normalize_ws_path(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "/" {
        return "/mqtt".into();
    }
    if trimmed.starts_with('/') {
        trimmed.to_string()
    } else {
        format!("/{trimmed}")
    }
}

/// 拼出 rumqttc WebSocket 传输需要的完整地址：ws(s)://host:port/path
/// 兼容用户在主机栏直接粘贴 ws:// 开头地址或带路径的地址（如 broker.emqx.io/mqtt）
fn ws_broker_url(host: &str, port: u16, ws_path: &str, secure: bool) -> String {
    let scheme = if secure { "wss" } else { "ws" };
    let mut rest = host.trim();
    for prefix in ["ws://", "wss://", "http://", "https://"] {
        if rest.len() >= prefix.len() && rest[..prefix.len()].eq_ignore_ascii_case(prefix) {
            rest = &rest[prefix.len()..];
            break;
        }
    }
    let rest = rest.trim_end_matches('/');
    let (host_part, embedded_path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], Some(&rest[idx..])),
        None => (rest, None),
    };
    let path = match embedded_path {
        Some(p) if p != "/" => p.to_string(),
        _ => normalize_ws_path(ws_path),
    };
    // 主机栏里已经带了端口（host:port 或 [ipv6]:port）则沿用，不再重复拼接
    let host_port = if host_part.starts_with('[') {
        if host_part.contains("]:") {
            host_part.to_string()
        } else {
            format!("{host_part}:{port}")
        }
    } else if host_part.matches(':').count() == 1 {
        host_part.to_string()
    } else if host_part.contains(':') {
        format!("[{host_part}]:{port}")
    } else {
        format!("{host_part}:{port}")
    };
    format!("{scheme}://{host_port}{path}")
}

fn friendly_error(raw: &str) -> String {
    let lower = raw.to_ascii_lowercase();
    if lower.contains("max payload size") || lower.contains("packet size limit") {
        format!("报文超过单包大小限制（{raw}）")
    } else if lower.contains("auth") || lower.contains("baduser") || lower.contains("notauthorized") || lower.contains("refused") && lower.contains("code") {
        format!("认证失败：用户名/密码错误或客户端无权限（{raw}）")
    } else if lower.contains("certificate") || lower.contains("invalidcert") || lower.contains("rustls") || lower.contains("tls") && lower.contains("error") {
        format!("TLS 证书校验失败（请确认 mqtts / wss 端口与域名证书正确）：{raw}")
    } else if lower.contains("dns") || lower.contains("lookup") || lower.contains("os error 11001") || lower.contains("name or service") {
        format!("主机地址解析失败（DNS 未找到该域名）：{raw}")
    } else if lower.contains("subprotocol") || lower.contains("websocket") || lower.contains("invalid protocol specified") {
        format!("WebSocket 握手失败（请确认端口为 WebSocket 端口、ws/wss 与路径一致，常见路径 /mqtt）：{raw}")
    } else if lower.contains("timeout") || lower.contains("timed out") || lower.contains("deadline") {
        format!("连接超时，未收到 Broker 响应：{raw}")
    } else if lower.contains("closed by peer") || lower.contains("connection reset") {
        format!("连接被远端关闭（请确认端口是 MQTT 端口、mqtt/mqtts/ws/wss 与 TLS 是否匹配）：{raw}")
    } else if lower.contains("refused") || lower.contains("os error 10061") || lower.contains("os error 111") || lower.contains("connectionrefused") {
        format!("连接被拒绝（请确认 Broker 已启动且 IP/端口正确）：{raw}")
    } else {
        raw.to_string()
    }
}

fn emit_msg_batch<R: Runtime>(app: &AppHandle<R>, batch: &mut Vec<MqttMessageEvent>) {
    if batch.is_empty() {
        return;
    }
    let payload = std::mem::take(batch);
    let _ = app.emit("mqtt://message-batch", payload);
}

fn emit_state<R: Runtime>(app: &AppHandle<R>, profile_id: &str, status: &str, message: Option<String>) {
    let _ = app.emit(
        "mqtt://state",
        MqttStateEvent {
            profile_id: profile_id.to_string(),
            status: status.to_string(),
            message,
        },
    );
}

async fn stop_session_inner(manager: &MqttManager, profile_id: &str) {
    let removed = {
        let mut map = manager.inner.lock().unwrap_or_else(|e| e.into_inner());
        map.remove(profile_id)
    };
    if let Some(sess) = removed {
        // 先置停止标记并立即中止 eventloop 任务（同时关闭 client 请求通道），避免断开期间继续收包
        sess.stop.store(true, Ordering::SeqCst);
        sess.task.abort();
        let _ = tokio::time::timeout(Duration::from_millis(500), sess.client.disconnect()).await;
    }
}

pub fn shutdown_on_exit(app: &AppHandle) {
    if let Some(manager) = app.try_state::<MqttManager>() {
        let sessions: Vec<RunningSession> = {
            let mut map = manager.inner.lock().unwrap_or_else(|e| e.into_inner());
            map.drain().map(|(_, s)| s).collect()
        };
        for s in sessions {
            s.stop.store(true, Ordering::SeqCst);
            s.task.abort();
        }
    }
}

fn spawn_v3_task<R: Runtime>(
    mut eventloop: V3EventLoop,
    client: V3Client,
    profile_id: String,
    app: AppHandle<R>,
    stop: Arc<AtomicBool>,
    subs: Arc<Mutex<HashMap<String, u8>>>,
    mut connack_tx: Option<oneshot::Sender<Result<(), String>>>,
) -> JoinHandle<()> {
    tokio::spawn(async move {
        let mut ever_connected = false;
        let mut online = false;
        let mut msg_batch: Vec<MqttMessageEvent> = Vec::new();
        loop {
            if stop.load(Ordering::SeqCst) {
                emit_msg_batch(&app, &mut msg_batch);
                break;
            }
            // 缓冲区非空时最多再等 50ms 就合批发一批，避免尾批消息一直滞留
            let polled = if msg_batch.is_empty() {
                Some(eventloop.poll().await)
            } else {
                match tokio::time::timeout(Duration::from_millis(50), eventloop.poll()).await {
                    Ok(r) => Some(r),
                    Err(_) => None,
                }
            };
            if polled.is_none() || msg_batch.len() >= 200 {
                emit_msg_batch(&app, &mut msg_batch);
            }
            let Some(poll_res) = polled else { continue };
            match poll_res {
                Ok(V3Event::Incoming(V3Packet::ConnAck(c))) => {
                    if c.code != V3ConnCode::Success {
                        let msg = friendly_error(&format!("{:?}", c.code));
                        emit_state(&app, &profile_id, "disconnected", Some(msg.clone()));
                        if let Some(tx) = connack_tx.take() {
                            let _ = tx.send(Err(msg));
                        }
                        break;
                    }
                    online = true;
                    ever_connected = true;
                    let current_subs: Vec<(String, u8)> = {
                        let map = subs.lock().unwrap_or_else(|e| e.into_inner());
                        map.iter().map(|(k, v)| (k.clone(), *v)).collect()
                    };
                    if !current_subs.is_empty() {
                        let c = client.clone();
                        tokio::spawn(async move {
                            for (topic, q) in current_subs {
                                let _ = c.subscribe(&topic, v3_qos(q)).await;
                            }
                        });
                    }
                    emit_state(&app, &profile_id, "connected", None);
                    if let Some(tx) = connack_tx.take() {
                        let _ = tx.send(Ok(()));
                    }
                }
                Ok(V3Event::Incoming(V3Packet::Publish(p))) => {
                    if stop.load(Ordering::SeqCst) || !online {
                        continue;
                    }
                    msg_batch.push(MqttMessageEvent {
                        profile_id: profile_id.clone(),
                        topic: p.topic,
                        payload_base64: B64.encode(&p.payload),
                        qos: v3_qos_num(p.qos),
                        retain: p.retain,
                        time: now_ms(),
                    });
                    if msg_batch.len() >= 200 {
                        emit_msg_batch(&app, &mut msg_batch);
                    }
                }
                Ok(_) => {}
                Err(e) => {
                    if stop.load(Ordering::SeqCst) {
                        break;
                    }
                    emit_msg_batch(&app, &mut msg_batch);
                    let raw_err = e.to_string();
                    let lower_err = raw_err.to_ascii_lowercase();
                    if lower_err.contains("max payload size") || lower_err.contains("packet size limit") {
                        // 单包超大小限制属于确定性错误，重连只会再次触发；断开并停止重连
                        let msg = format!(
                            "{}。已停止自动重连，请缩小订阅范围（避免 # 匹配超大列表报文）后手动重连",
                            friendly_error(&raw_err)
                        );
                        emit_state(&app, &profile_id, "disconnected", Some(msg.clone()));
                        if let Some(tx) = connack_tx.take() {
                            let _ = tx.send(Err(msg));
                        }
                        break;
                    }
                    let msg = friendly_error(&raw_err);
                    if !ever_connected {
                        emit_state(&app, &profile_id, "disconnected", Some(msg.clone()));
                        if let Some(tx) = connack_tx.take() {
                            let _ = tx.send(Err(msg));
                        }
                        break;
                    } else {
                        if online {
                            online = false;
                            emit_state(
                                &app,
                                &profile_id,
                                "disconnected",
                                Some(format!("连接中断：{msg}，正在尝试自动重连…")),
                            );
                        }
                        tokio::time::sleep(Duration::from_millis(1500)).await;
                    }
                }
            }
        }
    })
}

fn spawn_v5_task<R: Runtime>(
    mut eventloop: V5EventLoop,
    client: V5Client,
    profile_id: String,
    app: AppHandle<R>,
    stop: Arc<AtomicBool>,
    subs: Arc<Mutex<HashMap<String, u8>>>,
    mut connack_tx: Option<oneshot::Sender<Result<(), String>>>,
) -> JoinHandle<()> {
    tokio::spawn(async move {
        let mut ever_connected = false;
        let mut online = false;
        let mut msg_batch: Vec<MqttMessageEvent> = Vec::new();
        loop {
            if stop.load(Ordering::SeqCst) {
                emit_msg_batch(&app, &mut msg_batch);
                break;
            }
            // 缓冲区非空时最多再等 50ms 就合批发一批，避免尾批消息一直滞留
            let polled = if msg_batch.is_empty() {
                Some(eventloop.poll().await)
            } else {
                match tokio::time::timeout(Duration::from_millis(50), eventloop.poll()).await {
                    Ok(r) => Some(r),
                    Err(_) => None,
                }
            };
            if polled.is_none() || msg_batch.len() >= 200 {
                emit_msg_batch(&app, &mut msg_batch);
            }
            let Some(poll_res) = polled else { continue };
            match poll_res {
                Ok(V5Event::Incoming(V5Packet::ConnAck(c))) => {
                    if c.code != V5ConnCode::Success {
                        let msg = friendly_error(&format!("{:?}", c.code));
                        emit_state(&app, &profile_id, "disconnected", Some(msg.clone()));
                        if let Some(tx) = connack_tx.take() {
                            let _ = tx.send(Err(msg));
                        }
                        break;
                    }
                    online = true;
                    ever_connected = true;
                    let current_subs: Vec<(String, u8)> = {
                        let map = subs.lock().unwrap_or_else(|e| e.into_inner());
                        map.iter().map(|(k, v)| (k.clone(), *v)).collect()
                    };
                    if !current_subs.is_empty() {
                        let c = client.clone();
                        tokio::spawn(async move {
                            for (topic, q) in current_subs {
                                let _ = c.subscribe(&topic, v5_qos(q)).await;
                            }
                        });
                    }
                    emit_state(&app, &profile_id, "connected", None);
                    if let Some(tx) = connack_tx.take() {
                        let _ = tx.send(Ok(()));
                    }
                }
                Ok(V5Event::Incoming(V5Packet::Publish(p))) => {
                    if stop.load(Ordering::SeqCst) || !online {
                        continue;
                    }
                    let topic = String::from_utf8_lossy(&p.topic).into_owned();
                    msg_batch.push(MqttMessageEvent {
                        profile_id: profile_id.clone(),
                        topic,
                        payload_base64: B64.encode(&p.payload),
                        qos: v5_qos_num(p.qos),
                        retain: p.retain,
                        time: now_ms(),
                    });
                    if msg_batch.len() >= 200 {
                        emit_msg_batch(&app, &mut msg_batch);
                    }
                }
                Ok(_) => {}
                Err(e) => {
                    if stop.load(Ordering::SeqCst) {
                        break;
                    }
                    emit_msg_batch(&app, &mut msg_batch);
                    let raw_err = e.to_string();
                    let lower_err = raw_err.to_ascii_lowercase();
                    if lower_err.contains("max payload size") || lower_err.contains("packet size limit") {
                        // 单包超大小限制属于确定性错误，重连只会再次触发；断开并停止重连
                        let msg = format!(
                            "{}。已停止自动重连，请缩小订阅范围（避免 # 匹配超大列表报文）后手动重连",
                            friendly_error(&raw_err)
                        );
                        emit_state(&app, &profile_id, "disconnected", Some(msg.clone()));
                        if let Some(tx) = connack_tx.take() {
                            let _ = tx.send(Err(msg));
                        }
                        break;
                    }
                    let msg = friendly_error(&raw_err);
                    if !ever_connected {
                        emit_state(&app, &profile_id, "disconnected", Some(msg.clone()));
                        if let Some(tx) = connack_tx.take() {
                            let _ = tx.send(Err(msg));
                        }
                        break;
                    } else {
                        if online {
                            online = false;
                            emit_state(
                                &app,
                                &profile_id,
                                "disconnected",
                                Some(format!("连接中断：{msg}，正在尝试自动重连…")),
                            );
                        }
                        tokio::time::sleep(Duration::from_millis(1500)).await;
                    }
                }
            }
        }
    })
}

fn build_client_pair(
    req: &MqttConnectReq,
    client_id: String,
) -> Result<PollLoopKind, String> {
    let host = req.host.trim();
    if host.is_empty() {
        return Err("请填写 MQTT 主机地址".into());
    }
    if req.port == 0 {
        return Err("请填写正确的端口".into());
    }
    let keep_alive = Duration::from_secs(req.keep_alive.clamp(5, 600));
    let protocol = req.protocol.as_str();
    let transport = build_transport(protocol)?;
    // rumqttc 的 WebSocket 传输要求 broker_addr 是完整的 ws(s)://host:port/path 地址
    let broker_addr = if protocol == "ws" || protocol == "wss" {
        ws_broker_url(host, req.port, &req.ws_path, protocol == "wss")
    } else {
        host.to_string()
    };

    if req.version == "5.0" {
        let mut opts = V5Options::new(client_id, broker_addr.clone(), req.port);
        opts.set_keep_alive(keep_alive);
        opts.set_clean_start(req.clean_session);
        opts.set_connection_timeout(10);
        if !req.username.is_empty() {
            opts.set_credentials(req.username.clone(), req.password.clone());
        }
        opts.set_transport(transport);
        // rumqttc 默认入包上限仅 10KB，工业列表类报文极易触发；放宽至 1MB（兼顾列表报文与内存安全）
        opts.set_max_packet_size(Some(1024 * 1024));
        let (client, eventloop) = V5Client::new(opts, 100);
        Ok(PollLoopKind::V5(client, eventloop))
    } else {
        let mut opts = V3Options::new(client_id, broker_addr, req.port);
        opts.set_keep_alive(keep_alive);
        opts.set_clean_session(req.clean_session);
        if !req.username.is_empty() {
            opts.set_credentials(req.username.clone(), req.password.clone());
        }
        opts.set_transport(transport);
        opts.set_max_packet_size(1024 * 1024, 1024 * 1024);
        let (client, eventloop) = V3Client::new(opts, 100);
        Ok(PollLoopKind::V3(client, eventloop))
    }
}

enum PollLoopKind {
    V3(V3Client, V3EventLoop),
    V5(V5Client, V5EventLoop),
}

impl PollLoopKind {
    fn client_handle(&self) -> MqttClient {
        match self {
            PollLoopKind::V3(c, _) => MqttClient::V3(c.clone()),
            PollLoopKind::V5(c, _) => MqttClient::V5(c.clone()),
        }
    }
}

#[tauri::command]
pub async fn mqtt_connect(
    state: State<'_, MqttManager>,
    app: AppHandle,
    req: MqttConnectReq,
) -> Result<String, String> {
    connect_inner(&state, &app, req).await
}

async fn connect_inner<R: Runtime>(
    manager: &MqttManager,
    app: &AppHandle<R>,
    req: MqttConnectReq,
) -> Result<String, String> {
    let profile_id = req.profile_id.trim().to_string();
    if profile_id.is_empty() {
        return Err("缺少连接标识 profileId".into());
    }
    stop_session_inner(manager, &profile_id).await;

    let client_id = if req.client_id.trim().is_empty() {
        format!("xboard-{}", &uuid::Uuid::new_v4().simple().to_string()[..8])
    } else {
        req.client_id.trim().to_string()
    };

    let loop_kind = build_client_pair(&req, client_id)?;
    let client = loop_kind.client_handle();
    let stop = Arc::new(AtomicBool::new(false));
    let subs: Arc<Mutex<HashMap<String, u8>>> = Arc::new(Mutex::new(HashMap::new()));
    let (tx, rx) = oneshot::channel::<Result<(), String>>();

    let task = match loop_kind {
        PollLoopKind::V3(c, el) => spawn_v3_task(
            el,
            c,
            profile_id.clone(),
            app.clone(),
            stop.clone(),
            subs.clone(),
            Some(tx),
        ),
        PollLoopKind::V5(c, el) => spawn_v5_task(
            el,
            c,
            profile_id.clone(),
            app.clone(),
            stop.clone(),
            subs.clone(),
            Some(tx),
        ),
    };

    {
        let mut map = manager.inner.lock().unwrap_or_else(|e| e.into_inner());
        map.insert(
            profile_id.clone(),
            RunningSession {
                client: client.clone(),
                task,
                stop,
                subs,
            },
        );
    }

    emit_state(&app, &profile_id, "connecting", None);

    match tokio::time::timeout(Duration::from_secs(15), rx).await {
        Ok(Ok(Ok(()))) => Ok("已连接 MQTT Broker".into()),
        Ok(Ok(Err(msg))) => {
            // 后台任务在握手失败时已发送过一次带原因的 disconnected 事件，避免重复推送
            stop_session_inner(manager, &profile_id).await;
            Err(msg)
        }
        Ok(Err(_)) => {
            stop_session_inner(manager, &profile_id).await;
            Err("MQTT 事件循环异常关闭，连接未完成".into())
        }
        Err(_) => {
            stop_session_inner(manager, &profile_id).await;
            let msg = "连接超时（15 秒内未完成 MQTT 握手）".to_string();
            emit_state(app, &profile_id, "disconnected", Some(msg.clone()));
            Err(msg)
        }
    }
}

#[tauri::command]
pub async fn mqtt_disconnect(
    state: State<'_, MqttManager>,
    app: AppHandle,
    profile_id: String,
) -> Result<(), String> {
    disconnect_inner(&state, &app, &profile_id).await
}

async fn disconnect_inner<R: Runtime>(
    manager: &MqttManager,
    app: &AppHandle<R>,
    profile_id: &str,
) -> Result<(), String> {
    stop_session_inner(manager, profile_id).await;
    emit_state(app, profile_id, "disconnected", None);
    Ok(())
}

#[tauri::command]
pub async fn mqtt_subscribe(
    state: State<'_, MqttManager>,
    profile_id: String,
    topic: String,
    qos: u8,
) -> Result<(), String> {
    let client = {
        let map = state.inner.lock().unwrap_or_else(|e| e.into_inner());
        map.get(&profile_id).map(|s| s.client.clone())
    };
    let client = client.ok_or_else(|| "MQTT 会话未连接".to_string())?;
    client.subscribe(&topic, qos.min(2)).await?;
    let mut map = state.inner.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(sess) = map.get_mut(&profile_id) {
        let mut subs = sess.subs.lock().unwrap_or_else(|e| e.into_inner());
        subs.insert(topic, qos.min(2));
    }
    Ok(())
}

#[tauri::command]
pub async fn mqtt_unsubscribe(
    state: State<'_, MqttManager>,
    profile_id: String,
    topic: String,
) -> Result<(), String> {
    let client = {
        let mut map = state.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(sess) = map.get_mut(&profile_id) {
            let mut subs = sess.subs.lock().unwrap_or_else(|e| e.into_inner());
            subs.remove(&topic);
            Some(sess.client.clone())
        } else {
            None
        }
    };
    if let Some(c) = client {
        c.unsubscribe(&topic).await.map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn mqtt_publish(
    state: State<'_, MqttManager>,
    profile_id: String,
    topic: String,
    payload_base64: String,
    qos: u8,
    retain: bool,
) -> Result<(), String> {
    let client = {
        let map = state.inner.lock().unwrap_or_else(|e| e.into_inner());
        map.get(&profile_id).map(|s| s.client.clone())
    };
    let client = client.ok_or_else(|| "MQTT 会话未连接，请先点击「连接」".to_string())?;
    let bytes = B64
        .decode(payload_base64.trim().as_bytes())
        .map_err(|e| format!("报文 Base64 解码失败：{e}"))?;
    client.publish(&topic, qos.min(2), retain, bytes).await
}

#[tauri::command]
pub async fn mqtt_test_connection(req: MqttConnectReq) -> Result<String, String> {
    let suffix = &uuid::Uuid::new_v4().simple().to_string()[..8];
    let test_client_id = format!("{}-t{}", req.client_id.trim(), suffix);
    let mut clean_req = req.clone();
    clean_req.clean_session = true;
    let loop_kind = build_client_pair(&clean_req, test_client_id)?;
    let client = loop_kind.client_handle();

    let app_result = tokio::time::timeout(Duration::from_secs(12), async move {
        match loop_kind {
            PollLoopKind::V3(_, mut el) => loop {
                match el.poll().await {
                    Ok(V3Event::Incoming(V3Packet::ConnAck(ack))) => {
                        if ack.code == V3ConnCode::Success {
                            break Ok::<(), String>(());
                        } else {
                            break Err(friendly_error(&format!("{:?}", ack.code)));
                        }
                    }
                    Ok(_) => {}
                    Err(e) => break Err(friendly_error(&e.to_string())),
                }
            },
            PollLoopKind::V5(_, mut el) => loop {
                match el.poll().await {
                    Ok(V5Event::Incoming(V5Packet::ConnAck(ack))) => {
                        if ack.code == V5ConnCode::Success {
                            break Ok::<(), String>(());
                        } else {
                            break Err(friendly_error(&format!("{:?}", ack.code)));
                        }
                    }
                    Ok(_) => {}
                    Err(e) => break Err(friendly_error(&e.to_string())),
                }
            },
        }
    })
    .await;

    // 关闭测试用连接，避免占用会话
    let _ = tokio::time::timeout(Duration::from_secs(2), client.disconnect()).await;

    match app_result {
        Ok(Ok(())) => Ok("MQTT Broker 连接测试成功".into()),
        Ok(Err(msg)) => Err(msg),
        Err(_) => Err("连接超时（12 秒内未完成 MQTT 握手）".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;
    use serde_json::json;
    use std::sync::Mutex;
    use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};
    use tauri::Listener;

    #[test]
    fn friendly_error_classifies_payload_limit_not_refused() {
        let raw = "Mqtt state: Mqtt serialization/deserialization error: Max Payload size of 10240 has been exceeded by packet of 11123 bytes";
        let msg = friendly_error(raw);
        assert!(msg.contains("单包大小限制"), "误分类: {msg}");
        assert!(!msg.contains("连接被拒绝"), "不应误判为拒绝连接: {msg}");
    }

    #[test]
    fn ws_broker_url_builds_expected_url() {
        assert_eq!(ws_broker_url("broker.emqx.io", 8083, "", false), "ws://broker.emqx.io:8083/mqtt");
        assert_eq!(ws_broker_url("broker.emqx.io", 8084, "mqtt", true), "wss://broker.emqx.io:8084/mqtt");
        assert_eq!(
            ws_broker_url("ws://broker.emqx.io:8083/mqtt", 8083, "", false),
            "ws://broker.emqx.io:8083/mqtt"
        );
        assert_eq!(ws_broker_url("broker.emqx.io/custom", 8083, "/mqtt", false), "ws://broker.emqx.io:8083/custom");
        assert_eq!(ws_broker_url("::1", 8083, "/ws", false), "ws://[::1]:8083/ws");
        assert_eq!(ws_broker_url("[::1]", 8083, "", false), "ws://[::1]:8083/mqtt");
    }

    fn sample_req(host: &str, port: u16, protocol: &str, version: &str) -> MqttConnectReq {
        MqttConnectReq {
            profile_id: format!("test-{}", &uuid::Uuid::new_v4().simple().to_string()[..6]),
            host: host.into(),
            port,
            username: String::new(),
            password: String::new(),
            version: version.into(),
            protocol: protocol.into(),
            ws_path: String::new(),
            client_id: String::new(),
            keep_alive: 30,
            clean_session: true,
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "需要公网访问测试 MQTT Broker"]
    async fn real_test_connection_tcp_tls_and_refused() {
        let r3 = mqtt_test_connection(sample_req("broker.emqx.io", 1883, "mqtt", "3.1.1")).await;
        println!("v3 test: {:?}", r3);
        assert!(r3.is_ok(), "MQTT 3.1.1 握手失败: {:?}", r3);

        let r5 = mqtt_test_connection(sample_req("broker.emqx.io", 1883, "mqtt", "5.0")).await;
        println!("v5 test: {:?}", r5);
        assert!(r5.is_ok(), "MQTT 5.0 握手失败: {:?}", r5);

        let rtls = mqtt_test_connection(sample_req("broker.emqx.io", 8883, "mqtts", "3.1.1")).await;
        println!("mqtts test: {:?}", rtls);
        assert!(rtls.is_ok(), "MQTT over TLS (mqtts:8883) 握手失败: {:?}", rtls);

        let rws = mqtt_test_connection(sample_req("broker.emqx.io", 8083, "ws", "3.1.1")).await;
        println!("ws test: {:?}", rws);
        assert!(rws.is_ok(), "MQTT over WebSocket (ws:8083/mqtt) 握手失败: {:?}", rws);

        let rwss = mqtt_test_connection(sample_req("broker.emqx.io", 8084, "wss", "5.0")).await;
        println!("wss test: {:?}", rwss);
        assert!(rwss.is_ok(), "MQTT over Secure WebSocket (wss:8084/mqtt) 握手失败: {:?}", rwss);

        let rref = mqtt_test_connection(sample_req("127.0.0.1", 1883, "mqtt", "3.1.1")).await;
        println!("refused test: {:?}", rref);
        assert!(rref.is_err(), "关闭的本地端口不应连接成功");

        let rdns = mqtt_test_connection(sample_req("nonexistent-xboard-mqtt-host.invalid", 1883, "mqtt", "3.1.1")).await;
        println!("dns fail test: {:?}", rdns);
        assert!(rdns.is_err());
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "需要公网访问测试 MQTT Broker"]
    async fn real_ipc_connect_subscribe_publish_receive_disconnect() {
        let app = mock_builder()
            .manage(MqttManager::default())
            .invoke_handler(tauri::generate_handler![
                mqtt_subscribe,
                mqtt_unsubscribe,
                mqtt_publish
            ])
            .build(mock_context(noop_assets()))
            .expect("build mock tauri app failed");
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .expect("build mock webview failed");

        let received: Arc<Mutex<Vec<(String, Vec<u8>, u8)>>> = Arc::new(Mutex::new(Vec::new()));
        let sink = received.clone();
        app.listen("mqtt://message", move |ev| {
            let v: serde_json::Value = serde_json::from_str(ev.payload()).unwrap();
            let topic = v.get("topic").and_then(|x| x.as_str()).unwrap_or("").to_string();
            let b64 = v.get("payloadBase64").and_then(|x| x.as_str()).unwrap_or("");
            let qos = v.get("qos").and_then(|x| x.as_u64()).unwrap_or(0) as u8;
            let bytes = base64::engine::general_purpose::STANDARD.decode(b64).unwrap_or_default();
            sink.lock().unwrap().push((topic, bytes, qos));
        });

        async fn invoke_async(
            webview: tauri::WebviewWindow<tauri::test::MockRuntime>,
            cmd: &str,
            args: serde_json::Value,
        ) -> Result<serde_json::Value, String> {
            let cmd_owned = cmd.to_string();
            tokio::task::spawn_blocking(move || {
                let res = get_ipc_response(
                    &webview,
                    tauri::webview::InvokeRequest {
                        cmd: cmd_owned,
                        callback: tauri::ipc::CallbackFn(0),
                        error: tauri::ipc::CallbackFn(1),
                        url: "http://tauri.localhost".parse().unwrap(),
                        body: tauri::ipc::InvokeBody::Json(args),
                        headers: Default::default(),
                        invoke_key: INVOKE_KEY.to_string(),
                    },
                );
                match res {
                    Ok(b) => b
                        .deserialize::<serde_json::Value>()
                        .map_err(|e| format!("反序列化失败: {e}")),
                    Err(e) => Err(e.to_string()),
                }
            })
            .await
            .map_err(|e| e.to_string())?
        }

        let mut raw_payload = b"xb-it MQTT binary + UTF8 ".to_vec();
        raw_payload.extend_from_slice(&[0x00, 0xff, 0x01, 0x02]);
        raw_payload.extend_from_slice("测试".as_bytes());
        let b64 = base64::engine::general_purpose::STANDARD.encode(&raw_payload);

        for (version, qos) in [("3.1.1", 0u8), ("5.0", 1u8)] {
            let mut req = sample_req("broker.emqx.io", 1883, "mqtt", version);
            req.profile_id = format!("it-{}-{}", version.replace('.', ""), &uuid::Uuid::new_v4().simple().to_string()[..8]);
            req.keep_alive = 30;
            let pid = req.profile_id.clone();
            let topic = format!("xboard/it/{}/verify", uuid::Uuid::new_v4().simple().to_string());

            let conn = connect_inner(&app.state::<MqttManager>(), &app.handle(), req).await;
            assert!(conn.is_ok(), "{} mqtt_connect 失败: {:?}", version, conn);

            let sub = invoke_async(webview.clone(), "mqtt_subscribe", json!({
                "profileId": pid, "topic": topic, "qos": qos
            }))
            .await;
            assert!(sub.is_ok(), "{} mqtt_subscribe 失败: {:?}", version, sub);
            tokio::time::sleep(Duration::from_millis(800)).await;

            let pub_res = invoke_async(webview.clone(), "mqtt_publish", json!({
                "profileId": pid, "topic": topic, "payloadBase64": b64, "qos": qos, "retain": false
            }))
            .await;
            assert!(pub_res.is_ok(), "{} mqtt_publish 失败: {:?}", version, pub_res);

            let mut matched = false;
            for _ in 0..40 {
                tokio::time::sleep(Duration::from_millis(250)).await;
                let found = {
                    let list = received.lock().unwrap();
                    list.iter().find(|(t, data, q)| {
                        *t == topic && data.as_slice() == raw_payload.as_slice() && *q == qos
                    }).cloned()
                };
                if let Some(hit) = found {
                    println!("{} 收到回传报文: topic={} qos={} bytes={}", version, hit.0, hit.2, hit.1.len());
                    matched = true;
                    break;
                }
            }
            assert!(matched, "{} 10 秒内未收到完整回传报文", version);

            let unsub = invoke_async(webview.clone(), "mqtt_unsubscribe", json!({
                "profileId": pid, "topic": topic
            }))
            .await;
            assert!(unsub.is_ok(), "{} mqtt_unsubscribe 失败: {:?}", version, unsub);

            let disc = disconnect_inner(&app.state::<MqttManager>(), &app.handle(), &pid).await;
            assert!(disc.is_ok(), "{} mqtt_disconnect 失败: {:?}", version, disc);

            let pub_after = invoke_async(webview.clone(), "mqtt_publish", json!({
                "profileId": pid, "topic": topic, "payloadBase64": b64, "qos": qos, "retain": false
            }))
            .await;
            assert!(pub_after.is_err(), "断开后发布必须报错");
        }
    }
}
