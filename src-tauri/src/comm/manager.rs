use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use parking_lot::Mutex as PLMutex;
use serialport::{DataBits, FlowControl, Parity, SerialPort, StopBits};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream, UdpSocket};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use tokio::sync::{oneshot, watch};
use uuid::Uuid;

use super::framing::Framer;
use super::types::{
    b64_decode, friendly_error, now_ms, BatchEvent, ClientInfo, ClientsEvent, CommProfileConfig,
    ConnectResp, FramePayload, StateEvent,
};

const BATCH_FLUSH_MS: u64 = 25;
const BATCH_MAX_ITEMS: usize = 150;

pub enum SessionCmd {
    Write {
        bytes: Vec<u8>,
        target_client_id: Option<String>,
        peer_label: Option<String>,
        peer_key: Option<String>,
        summary_override: Option<String>,
        reply: oneshot::Sender<Result<(), String>>,
    },
    SetLines {
        dtr: bool,
        rts: bool,
    },
    SetTimer {
        enabled: bool,
        interval_ms: u64,
        data_base64: String,
        target_client_id: Option<String>,
        summary_override: Option<String>,
    },
    Close,
}

pub(crate) enum ClientCmd {
    Write(Vec<u8>),
    Disconnect,
}

pub(crate) struct ClientEntry {
    pub info: ClientInfo,
    pub cmd_tx: UnboundedSender<ClientCmd>,
    pub is_mock: bool,
}

pub struct SessionHandle {
    pub conn_id: String,
    pub cmd_tx: UnboundedSender<SessionCmd>,
    pub stop_tx: watch::Sender<bool>,
    pub clients: Arc<Mutex<HashMap<String, ClientEntry>>>,
}

#[derive(Default)]
pub struct CommManager {
    pub sessions: PLMutex<HashMap<String, SessionHandle>>,
    pub frame_tx: std::sync::OnceLock<UnboundedSender<(String, String, FramePayload)>>,
}

impl CommManager {
    pub fn emit_frame(&self, profile_id: &str, conn_id: &str, frame: FramePayload) {
        if let Some(tx) = self.frame_tx.get() {
            let _ = tx.send((profile_id.to_string(), conn_id.to_string(), frame));
        }
    }

}

fn emit_frame_app(app: &AppHandle, profile_id: &str, conn_id: &str, frame: FramePayload) {
    if let Some(m) = app.try_state::<CommManager>() {
        m.emit_frame(profile_id, conn_id, frame);
    }
}

pub(crate) fn emit_state(
    app: &AppHandle,
    profile_id: &str,
    conn_id: &str,
    status: &str,
    message: Option<String>,
) {
    let _ = app.emit(
        "comm://state",
        StateEvent {
            profile_id: profile_id.to_string(),
            conn_id: conn_id.to_string(),
            status: status.to_string(),
            message,
        },
    );
}

pub(crate) fn emit_clients(
    app: &AppHandle,
    profile_id: &str,
    conn_id: &str,
    clients: &Arc<Mutex<HashMap<String, ClientEntry>>>,
) {
    let _ = app.emit(
        "comm://clients",
        ClientsEvent {
            profile_id: profile_id.to_string(),
            conn_id: conn_id.to_string(),
            clients: clients_snapshot(clients),
        },
    );
}

fn clients_snapshot(clients: &Arc<Mutex<HashMap<String, ClientEntry>>>) -> Vec<ClientInfo> {
    let map = clients.lock().unwrap_or_else(|e| e.into_inner());
    let mut list: Vec<ClientInfo> = map.values().map(|e| e.info.clone()).collect();
    list.sort_by_key(|c| c.connected_at);
    list
}

/// 初始化全局报文攒批发送器（25ms 或攒满 150 条发一批，避免高频 read 刷爆前端 IPC）
pub fn init_on_startup(app: &AppHandle) {
    let (tx, mut rx) = unbounded_channel::<(String, String, FramePayload)>();
    if let Some(m) = app.try_state::<CommManager>() {
        let _ = m.frame_tx.set(tx);
    }
    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut buf: HashMap<(String, String), Vec<FramePayload>> = HashMap::new();
        let mut total: usize = 0;
        let mut tick = tokio::time::interval(Duration::from_millis(BATCH_FLUSH_MS));
        loop {
            tokio::select! {
                item = rx.recv() => {
                    match item {
                        Some((pid, cid, frame)) => {
                            buf.entry((pid, cid)).or_default().push(frame);
                            total += 1;
                            if total >= BATCH_MAX_ITEMS {
                                flush_batches(&app_handle, &mut buf, &mut total);
                            }
                        }
                        None => {
                            flush_batches(&app_handle, &mut buf, &mut total);
                            break;
                        }
                    }
                }
                _ = tick.tick() => {
                    if total > 0 {
                        flush_batches(&app_handle, &mut buf, &mut total);
                    }
                }
            }
        }
    });
}

fn flush_batches(
    app: &AppHandle,
    buf: &mut HashMap<(String, String), Vec<FramePayload>>,
    total: &mut usize,
) {
    if *total == 0 {
        return;
    }
    let drained = std::mem::take(buf);
    *total = 0;
    for ((profile_id, conn_id), items) in drained {
        if items.is_empty() {
            continue;
        }
        let _ = app.emit(
            "comm://frames",
            BatchEvent {
                profile_id,
                conn_id,
                items,
            },
        );
    }
}

pub fn shutdown_on_exit(app: &AppHandle) {
    if let Some(m) = app.try_state::<CommManager>() {
        let handles: Vec<SessionHandle> = {
            let mut map = m.sessions.lock();
            std::mem::take(&mut *map).into_values().collect()
        };
        for h in handles {
            let _ = h.stop_tx.send(true);
            let _ = h.cmd_tx.send(SessionCmd::Close);
        }
    }
}

pub fn stop_session_inner(manager: &CommManager, profile_id: &str) {
    if let Some(h) = manager.sessions.lock().remove(profile_id) {
        let _ = h.stop_tx.send(true);
        let _ = h.cmd_tx.send(SessionCmd::Close);
    }
}

pub fn write_session(
    manager: &CommManager,
    profile_id: &str,
    bytes: Vec<u8>,
    target_client_id: Option<String>,
    peer_label: Option<String>,
    peer_key: Option<String>,
    summary_override: Option<String>,
) -> Result<oneshot::Receiver<Result<(), String>>, String> {
    let tx = {
        let map = manager.sessions.lock();
        map.get(profile_id)
            .map(|h| h.cmd_tx.clone())
            .ok_or_else(|| "会话未连接或已断开，请先点击「重连」".to_string())?
    };
    let (reply_tx, reply_rx) = oneshot::channel();
    tx.send(SessionCmd::Write {
        bytes,
        target_client_id,
        peer_label,
        peer_key,
        summary_override,
        reply: reply_tx,
    })
    .map_err(|_| "会话后台任务已退出，请重新连接".to_string())?;
    Ok(reply_rx)
}

pub fn set_session_lines(
    manager: &CommManager,
    profile_id: &str,
    dtr: bool,
    rts: bool,
) -> Result<(), String> {
    let tx = manager
        .sessions
        .lock()
        .get(profile_id)
        .map(|h| h.cmd_tx.clone())
        .ok_or_else(|| "串口会话未打开".to_string())?;
    tx.send(SessionCmd::SetLines { dtr, rts })
        .map_err(|_| "串口会话后台任务已退出".to_string())
}

pub fn set_session_timer(
    manager: &CommManager,
    profile_id: &str,
    enabled: bool,
    interval_ms: u64,
    data_base64: String,
    target_client_id: Option<String>,
    summary_override: Option<String>,
) -> Result<(), String> {
    let tx = {
        let map = manager.sessions.lock();
        map.get(profile_id)
            .map(|h| h.cmd_tx.clone())
            .ok_or_else(|| "会话未连接，无法开启定时发送".to_string())?
    };
    // 先本地校验一次 base64，前端拿到即时报错
    if enabled {
        let _ = b64_decode(&data_base64)?;
    }
    tx.send(SessionCmd::SetTimer {
        enabled,
        interval_ms,
        data_base64,
        target_client_id,
        summary_override,
    })
    .map_err(|_| "会话后台任务已退出".to_string())
}

pub fn disconnect_client_inner(
    app: &AppHandle,
    manager: &CommManager,
    profile_id: &str,
    client_id: &str,
) -> Result<(), String> {
    let (handle_conn_id, handle_clients) = {
        let map = manager.sessions.lock();
        let h = map.get(profile_id).ok_or_else(|| "会话未连接".to_string())?;
        (h.conn_id.clone(), h.clients.clone())
    };
    {
        let mut clients = handle_clients.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(entry) = clients.get(client_id) {
            let tx = entry.cmd_tx.clone();
            let is_mock = entry.is_mock;
            if is_mock {
                clients.remove(client_id);
            } else {
                let _ = tx.send(ClientCmd::Disconnect);
            }
            if is_mock {
                drop(clients);
                emit_clients(app, profile_id, &handle_conn_id, &handle_clients);
            }
            return Ok(());
        }
    }
    Err("该客户端已不在线".into())
}

struct TimerState {
    next_at: Instant,
    interval: Duration,
    bytes: Vec<u8>,
    txn: u16,
    target_client_id: Option<String>,
    summary_override: Option<String>,
}

impl TimerState {
    fn from_cfg(
        enabled: bool,
        interval_ms: u64,
        data_base64: &str,
        target_client_id: Option<String>,
        summary_override: Option<String>,
        prev_txn: Option<u16>,
    ) -> Result<Option<Self>, String> {
        if !enabled {
            return Ok(None);
        }
        let bytes = b64_decode(data_base64)?;
        if bytes.is_empty() {
            return Err("定时发送内容不能为空".into());
        }
        let interval_ms = interval_ms.max(50);
        let interval = Duration::from_millis(interval_ms);
        let txn = prev_txn.unwrap_or_else(|| {
            if bytes.len() >= 2 {
                u16::from_be_bytes([bytes[0], bytes[1]]).max(1)
            } else {
                1
            }
        });
        Ok(Some(Self {
            next_at: Instant::now() + interval,
            interval,
            bytes,
            txn,
            target_client_id,
            summary_override,
        }))
    }

    fn next_frame(&mut self, is_mb_tcp: bool) -> Vec<u8> {
        let mut b = self.bytes.clone();
        if is_mb_tcp && b.len() >= 7 {
            b[0] = (self.txn >> 8) as u8;
            b[1] = (self.txn & 0xff) as u8;
            self.txn = self.txn.wrapping_add(1).max(1);
        }
        self.next_at = Instant::now() + self.interval;
        b
    }
}

fn write_serial_all(port: &mut Box<dyn SerialPort>, bytes: &[u8]) -> Result<(), String> {
    let mut written = 0;
    let deadline = Instant::now() + Duration::from_secs(3);
    while written < bytes.len() {
        match port.write(&bytes[written..]) {
            Ok(0) => return Err("串口写入返回 0 字节".into()),
            Ok(n) => written += n,
            Err(e) if e.kind() == std::io::ErrorKind::TimedOut => {
                if Instant::now() >= deadline {
                    return Err("串口写入超时".into());
                }
            }
            Err(e) => return Err(friendly_error(&e.to_string())),
        }
    }
    let _ = port.flush();
    Ok(())
}

pub async fn connect_profile(
    app: AppHandle,
    manager: &CommManager,
    profile: CommProfileConfig,
) -> Result<ConnectResp, String> {
    if profile.kind == "tcp-client" {
        if profile.remote_host.trim().is_empty() || profile.remote_port == 0 {
            return Err("请填写目标设备 IP 和端口".into());
        }
        if profile.remote_host == "0.0.0.0" || profile.remote_host == "255.255.255.255" {
            return Err(format!("目标地址 {} 不可作为客户端连接地址", profile.remote_host));
        }
    }
    if profile.kind == "tcp-server" && profile.local_port == 0 {
        // 允许 0 用于测试自动分配端口，但界面上已限制 1-65535
    }

    // 先断开旧会话，避免重复占用同一串口/本地端口
    stop_session_inner(manager, &profile.id);

    let conn_id = Uuid::new_v4().to_string();
    let (cmd_tx, cmd_rx) = unbounded_channel::<SessionCmd>();
    let (stop_tx, stop_rx) = watch::channel(false);
    let clients: Arc<Mutex<HashMap<String, ClientEntry>>> = Arc::new(Mutex::new(HashMap::new()));

    match profile.kind.as_str() {
        "serial" => {
            let p = profile.clone();
            let cid = conn_id.clone();
            // 打开串口放 blocking 池，避免驱动卡顿时阻塞 async runtime
            let mut port = tokio::task::spawn_blocking(move || {
                let mut b = serialport::new(p.com_port.trim(), p.baud)
                    .timeout(Duration::from_millis(5));
                b = b.data_bits(match p.data_bits {
                    5 => DataBits::Five,
                    6 => DataBits::Six,
                    7 => DataBits::Seven,
                    _ => DataBits::Eight,
                });
                b = b.stop_bits(if p.stop_bits == 2 { StopBits::Two } else { StopBits::One });
                b = b.parity(match p.parity.as_str() {
                    "odd" => Parity::Odd,
                    "even" => Parity::Even,
                    _ => Parity::None,
                });
                b = b.flow_control(match p.flow_control.as_str() {
                    "rtscts" => FlowControl::Hardware,
                    "xonxoff" => FlowControl::Software,
                    _ => FlowControl::None,
                });
                b.open()
                    .map_err(|e| friendly_error(&e.to_string()))
            })
            .await
            .map_err(|e| format!("打开串口任务异常: {e}"))??;

            let _ = port.write_data_terminal_ready(profile.dtr);
            let _ = port.write_request_to_send(profile.rts);
            let reader = port.try_clone().map_err(|e| friendly_error(&e.to_string()))?;
            let local_address = profile.com_port.clone();

            let app_c = app.clone();
            let pid = profile.id.clone();
            let cid_c = conn_id.clone();
            let proto = profile.protocol.clone();
            let baud = profile.baud;
            let thread_name = format!("comm-serial-{}", &cid[..8]);
            std::thread::Builder::new()
                .name(thread_name)
                .spawn(move || {
                    run_serial_thread(
                        app_c, pid, cid_c, proto, baud, port, reader, cmd_rx, stop_rx,
                    );
                })
                .map_err(|e| format!("启动串口读线程失败: {e}"))?;
            manager.sessions.lock().insert(
                profile.id.clone(),
                SessionHandle {
                    conn_id: conn_id.clone(),
                    cmd_tx,
                    stop_tx,
                    clients: clients.clone(),
                },
            );
            Ok(ConnectResp {
                conn_id,
                local_address: Some(local_address),
            })
        }
        "tcp-client" => {
            let (init_stream, local_addr) = match connect_tcp_once(&profile).await {
                Ok(s) => {
                    let la = s.local_addr().ok().map(|a| a.to_string());
                    (Some(s), la)
                }
                Err(e) => {
                    if !profile.auto_reconnect {
                        return Err(e);
                    }
                    emit_state(&app, &profile.id, &conn_id, "reconnecting", Some(e));
                    (None, None)
                }
            };
            let app_c = app.clone();
            let p_c = profile.clone();
            let cid_c = conn_id.clone();
            tauri::async_runtime::spawn(async move {
                run_tcp_client_session(app_c, p_c, cid_c, init_stream, cmd_rx, stop_rx).await;
            });
            manager.sessions.lock().insert(
                profile.id.clone(),
                SessionHandle {
                    conn_id: conn_id.clone(),
                    cmd_tx,
                    stop_tx,
                    clients: clients.clone(),
                },
            );
            Ok(ConnectResp {
                conn_id,
                local_address: local_addr,
            })
        }
        "tcp-server" => {
            let listener = TcpListener::bind((profile.local_host.as_str(), profile.local_port))
                .await
                .map_err(|e| format!("监听 {}:{} 失败：{}", profile.local_host, profile.local_port, friendly_error(&e.to_string())))?;
            let local_addr = listener.local_addr().ok().map(|a| a.to_string());
            let app_c = app.clone();
            let p_c = profile.clone();
            let cid_c = conn_id.clone();
            let clients_c = clients.clone();
            let stop_rx_c = stop_rx.clone();
            tauri::async_runtime::spawn(async move {
                run_tcp_server_session(app_c, p_c, cid_c, listener, cmd_rx, stop_rx_c, clients_c).await;
            });
            manager.sessions.lock().insert(
                profile.id.clone(),
                SessionHandle {
                    conn_id: conn_id.clone(),
                    cmd_tx,
                    stop_tx,
                    clients: clients.clone(),
                },
            );
            Ok(ConnectResp {
                conn_id,
                local_address: local_addr,
            })
        }
        "udp" => {
            let socket = UdpSocket::bind((profile.local_host.as_str(), profile.local_port))
                .await
                .map_err(|e| format!("绑定 UDP {}:{} 失败：{}", profile.local_host, profile.local_port, friendly_error(&e.to_string())))?;
            let local_addr = socket.local_addr().ok().map(|a| a.to_string());
            let app_c = app.clone();
            let p_c = profile.clone();
            let cid_c = conn_id.clone();
            tauri::async_runtime::spawn(async move {
                run_udp_session(app_c, p_c, cid_c, Arc::new(socket), cmd_rx, stop_rx).await;
            });
            manager.sessions.lock().insert(
                profile.id.clone(),
                SessionHandle {
                    conn_id: conn_id.clone(),
                    cmd_tx,
                    stop_tx,
                    clients: clients.clone(),
                },
            );
            Ok(ConnectResp {
                conn_id,
                local_address: local_addr,
            })
        }
        _ => Err(format!("未知的连接类型：{}", profile.kind)),
    }
}

async fn connect_tcp_once(profile: &CommProfileConfig) -> Result<TcpStream, String> {
    let addr = (profile.remote_host.as_str(), profile.remote_port);
    let fut = TcpStream::connect(addr);
    match tokio::time::timeout(Duration::from_millis(profile.timeout_ms.max(500)), fut).await {
        Ok(Ok(s)) => {
            let _ = s.set_nodelay(true);
            Ok(s)
        }
        Ok(Err(e)) => Err(format!(
            "连接 {}:{} 失败：{}",
            profile.remote_host,
            profile.remote_port,
            friendly_error(&e.to_string())
        )),
        Err(_) => Err(format!(
            "连接 {}:{} 超时（{} ms）",
            profile.remote_host, profile.remote_port, profile.timeout_ms
        )),
    }
}

fn handle_timer_cmd(
    enabled: bool,
    interval_ms: u64,
    data_base64: &str,
    target_client_id: Option<String>,
    summary_override: Option<String>,
    timer: &mut Option<TimerState>,
) -> Result<(), String> {
    let prev_txn = timer.as_ref().map(|t| t.txn);
    *timer = TimerState::from_cfg(
        enabled,
        interval_ms,
        data_base64,
        target_client_id,
        summary_override,
        prev_txn,
    )?;
    Ok(())
}

fn run_serial_thread(
    app: AppHandle,
    profile_id: String,
    conn_id: String,
    protocol: String,
    baud: u32,
    mut port: Box<dyn SerialPort>,
    mut reader: Box<dyn SerialPort>,
    mut rx: UnboundedReceiver<SessionCmd>,
    stop_rx: watch::Receiver<bool>,
) {
    let mut framer = Framer::mode_for_protocol(&protocol, baud, false);
    let mut timer: Option<TimerState> = None;
    let mut buf = [0u8; 8192];
    let mut fatal_msg: Option<String> = None;
    let mut manual_closed = false;

    'outer: loop {
        if *stop_rx.borrow() {
            manual_closed = true;
            break 'outer;
        }
        loop {
            match rx.try_recv() {
                Ok(cmd) => match cmd {
                    SessionCmd::Write { bytes, summary_override, peer_label, peer_key, reply, .. } => {
                        match write_serial_all(&mut port, &bytes) {
                            Ok(()) => {
                                emit_frame_app(
                                    &app,
                                    &profile_id,
                                    &conn_id,
                                    FramePayload::data("tx", &bytes)
                                        .with_peer(peer_label, peer_key)
                                        .with_summary(summary_override),
                                );
                                let _ = reply.send(Ok(()));
                            }
                            Err(msg) => {
                                let _ = reply.send(Err(msg.clone()));
                                fatal_msg = Some(msg);
                                break 'outer;
                            }
                        }
                    }
                    SessionCmd::SetLines { dtr, rts } => {
                        let _ = port.write_data_terminal_ready(dtr);
                        let _ = port.write_request_to_send(rts);
                    }
                    SessionCmd::SetTimer {
                        enabled,
                        interval_ms,
                        data_base64,
                        target_client_id,
                        summary_override,
                    } => {
                        let _ = handle_timer_cmd(
                            enabled,
                            interval_ms,
                            &data_base64,
                            target_client_id,
                            summary_override,
                            &mut timer,
                        );
                    }
                    SessionCmd::Close => {
                        manual_closed = true;
                        break 'outer;
                    }
                },
                Err(tokio::sync::mpsc::error::TryRecvError::Empty) => break,
                Err(tokio::sync::mpsc::error::TryRecvError::Disconnected) => {
                    manual_closed = true;
                    break 'outer;
                }
            }
        }

        match reader.read(&mut buf) {
            Ok(0) => {}
            Ok(n) => {
                for frame in framer.push(&buf[..n]) {
                    emit_frame_app(
                        &app,
                        &profile_id,
                        &conn_id,
                        FramePayload::data("rx", &frame),
                    );
                }
            }
            Err(e) => {
                if e.kind() != std::io::ErrorKind::TimedOut {
                    fatal_msg = Some(format!("串口读取中断：{}", friendly_error(&e.to_string())));
                    break 'outer;
                }
            }
        }

        if let Some(t) = timer.as_mut() {
            if Instant::now() >= t.next_at {
                let bytes = t.next_frame(protocol == "modbus-tcp");
                let summary = t.summary_override.clone();
                match write_serial_all(&mut port, &bytes) {
                    Ok(()) => {
                        emit_frame_app(
                            &app,
                            &profile_id,
                            &conn_id,
                            FramePayload::data("tx", &bytes).with_summary(summary),
                        );
                    }
                    Err(msg) => {
                        fatal_msg = Some(format!("定时发送失败，已停止：{msg}"));
                        break 'outer;
                    }
                }
            }
        }

        for frame in framer.tick() {
            emit_frame_app(
                &app,
                &profile_id,
                &conn_id,
                FramePayload::data("rx", &frame),
            );
        }
        std::thread::sleep(Duration::from_millis(2));
    }

    for frame in framer.flush_all() {
        emit_frame_app(&app, &profile_id, &conn_id, FramePayload::data("rx", &frame));
    }
    drop(port);
    let msg = if manual_closed {
        "串口已关闭".to_string()
    } else {
        fatal_msg.unwrap_or_else(|| "串口连接已断开".to_string())
    };
    emit_state(&app, &profile_id, &conn_id, "disconnected", Some(msg));
}

async fn run_tcp_client_session(
    app: AppHandle,
    profile: CommProfileConfig,
    conn_id: String,
    initial_stream: Option<TcpStream>,
    mut rx: UnboundedReceiver<SessionCmd>,
    mut stop_rx: watch::Receiver<bool>,
) {
    let profile_id = profile.id.clone();
    let is_mb_tcp = profile.protocol == "modbus-tcp";
    let mut pending_stream = initial_stream;
    let mut timer: Option<TimerState> = None;
    let mut last_drop_reason: Option<String> = None;
    let mut manual_close = false;

    loop {
        let stream = match pending_stream.take() {
            Some(s) => s,
            None => {
                let reason = last_drop_reason.clone().unwrap_or_else(|| "连接中断".to_string());
                match reconnect_until_connected(&app, &profile_id, &conn_id, &profile, &mut rx, &mut stop_rx, &mut timer, &reason).await {
                    Some(s) => s,
                    None => {
                        emit_state(&app, &profile_id, &conn_id, "disconnected", Some("已停止自动重连".into()));
                        return;
                    }
                }
            }
        };
        let (mut reader, mut writer) = stream.into_split();
        let mut framer = Framer::mode_for_protocol(&profile.protocol, 0, false);
        let mut tick = tokio::time::interval(Duration::from_millis(10));
        let mut buf = [0u8; 8192];

        loop {
            tokio::select! {
                _ = stop_rx.changed() => {
                    manual_close = true;
                    break;
                }
                cmd = rx.recv() => {
                    match cmd {
                        Some(SessionCmd::Write { bytes, peer_label, peer_key, summary_override, reply, .. }) => {
                            match writer.write_all(&bytes).await {
                                Ok(()) => {
                                    let _ = writer.flush().await;
                                    emit_frame_app(
                                        &app, &profile_id, &conn_id,
                                        FramePayload::data("tx", &bytes).with_peer(peer_label, peer_key).with_summary(summary_override),
                                    );
                                    let _ = reply.send(Ok(()));
                                }
                                Err(e) => {
                                    let msg = friendly_error(&e.to_string());
                                    let _ = reply.send(Err(msg.clone()));
                                    last_drop_reason = Some(format!("写入失败：{msg}"));
                                    break;
                                }
                            }
                        }
                        Some(SessionCmd::SetTimer { enabled, interval_ms, data_base64, target_client_id, summary_override }) => {
                            let _ = handle_timer_cmd(enabled, interval_ms, &data_base64, target_client_id, summary_override, &mut timer);
                        }
                        Some(SessionCmd::Close) | None => {
                            manual_close = true;
                            break;
                        }
                        Some(_) => {}
                    }
                }
                res = reader.read(&mut buf) => {
                    match res {
                        Ok(0) => {
                            last_drop_reason = Some("远端设备关闭了 TCP 连接".into());
                            break;
                        }
                        Ok(n) => {
                            for frame in framer.push(&buf[..n]) {
                                emit_frame_app(&app, &profile_id, &conn_id, FramePayload::data("rx", &frame));
                            }
                        }
                        Err(e) => {
                            last_drop_reason = Some(format!("网络读取异常：{}", friendly_error(&e.to_string())));
                            break;
                        }
                    }
                }
                _ = tick.tick() => {
                    for frame in framer.tick() {
                        emit_frame_app(&app, &profile_id, &conn_id, FramePayload::data("rx", &frame));
                    }
                    let due = timer.as_ref().map(|t| Instant::now() >= t.next_at).unwrap_or(false);
                    if due {
                        let (bytes, summary) = if let Some(t) = timer.as_mut() {
                            (t.next_frame(is_mb_tcp), t.summary_override.clone())
                        } else { (Vec::new(), None) };
                        if !bytes.is_empty() {
                            match writer.write_all(&bytes).await {
                                Ok(()) => {
                                    emit_frame_app(
                                        &app, &profile_id, &conn_id,
                                        FramePayload::data("tx", &bytes).with_summary(summary),
                                    );
                                }
                                Err(e) => {
                                    last_drop_reason = Some(format!("定时发送写入失败：{}", friendly_error(&e.to_string())));
                                    break;
                                }
                            }
                        }
                    }
                }
            }
        }

        drop(reader);
        drop(writer);
        for frame in framer.flush_all() {
            emit_frame_app(&app, &profile_id, &conn_id, FramePayload::data("rx", &frame));
        }

        if manual_close || *stop_rx.borrow() {
            emit_state(&app, &profile_id, &conn_id, "disconnected", Some("TCP 连接已关闭".into()));
            return;
        }

        if profile.auto_reconnect {
            pending_stream = None;
        } else {
            emit_state(
                &app,
                &profile_id,
                &conn_id,
                "disconnected",
                last_drop_reason.or_else(|| Some("连接已断开".into())),
            );
            return;
        }
    }
}

async fn reconnect_until_connected(
    app: &AppHandle,
    profile_id: &str,
    conn_id: &str,
    profile: &CommProfileConfig,
    rx: &mut UnboundedReceiver<SessionCmd>,
    stop_rx: &mut watch::Receiver<bool>,
    timer: &mut Option<TimerState>,
    initial_reason: &str,
) -> Option<TcpStream> {
    let mut reason = initial_reason.to_string();
    loop {
        emit_state(app, profile_id, conn_id, "reconnecting", Some(reason.clone()));
        let delay_ms = profile.reconnect_ms.clamp(300, 60_000);
        let mut sleep = Box::pin(tokio::time::sleep(Duration::from_millis(delay_ms)));
        loop {
            tokio::select! {
                _ = &mut sleep => break,
                _ = stop_rx.changed() => return None,
                cmd = rx.recv() => {
                    match cmd {
                        Some(SessionCmd::Close) | None => return None,
                        Some(SessionCmd::SetTimer { enabled, interval_ms, data_base64, target_client_id, summary_override }) => {
                            let _ = handle_timer_cmd(enabled, interval_ms, &data_base64, target_client_id, summary_override, timer);
                        }
                        Some(SessionCmd::Write { reply, .. }) => {
                            let _ = reply.send(Err("连接重连中，本次发送未执行".into()));
                        }
                        _ => {}
                    }
                }
            }
        }
        match connect_tcp_once(profile).await {
            Ok(s) => {
                emit_state(app, profile_id, conn_id, "connected", Some("自动重连成功".into()));
                return Some(s);
            }
            Err(e) => {
                reason = format!("{initial_reason} · 上次重连失败：{e}");
            }
        }
    }
}

fn tcp_server_write_targets(
    clients: &Arc<Mutex<HashMap<String, ClientEntry>>>,
    target_client_id: Option<&str>,
    bytes: &[u8],
) -> Result<usize, String> {
    let targets: Vec<UnboundedSender<ClientCmd>> = {
        let mut map = clients.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(cid) = target_client_id {
            if let Some(entry) = map.get_mut(cid) {
                entry.info.tx_bytes += bytes.len() as u64;
                vec![entry.cmd_tx.clone()]
            } else {
                return Err("目标客户端已断开连接".into());
            }
        } else {
            if map.is_empty() {
                return Err("当前没有已连接的客户端，请先接入客户端或选择模拟客户端".into());
            }
            map.values_mut()
                .map(|entry| {
                    entry.info.tx_bytes += bytes.len() as u64;
                    entry.cmd_tx.clone()
                })
                .collect()
        }
    };
    let mut sent = 0;
    for tx in targets {
        if tx.send(ClientCmd::Write(bytes.to_vec())).is_ok() {
            sent += 1;
        }
    }
    if sent == 0 {
        Err("客户端连接已失效，未能发出数据".into())
    } else {
        Ok(sent)
    }
}

async fn run_tcp_server_session(
    app: AppHandle,
    profile: CommProfileConfig,
    conn_id: String,
    listener: TcpListener,
    mut rx: UnboundedReceiver<SessionCmd>,
    mut stop_rx: watch::Receiver<bool>,
    clients: Arc<Mutex<HashMap<String, ClientEntry>>>,
) {
    let profile_id = profile.id.clone();
    let is_mb_tcp = profile.protocol == "modbus-tcp";
    let mut timer: Option<TimerState> = None;
    let mut tick = tokio::time::interval(Duration::from_millis(1000));
    let mut proto_tick = tokio::time::interval(Duration::from_millis(50));

    loop {
        tokio::select! {
            _ = stop_rx.changed() => break,
            cmd = rx.recv() => {
                match cmd {
                    Some(SessionCmd::Write { bytes, target_client_id, peer_label, peer_key, summary_override, reply }) => {
                        match tcp_server_write_targets(&clients, target_client_id.as_deref(), &bytes) {
                            Ok(_) => {
                                emit_frame_app(
                                    &app, &profile_id, &conn_id,
                                    FramePayload::data("tx", &bytes).with_peer(peer_label, peer_key).with_summary(summary_override),
                                );
                                let _ = reply.send(Ok(()));
                            }
                            Err(msg) => {
                                let _ = reply.send(Err(msg));
                            }
                        }
                    }
                    Some(SessionCmd::SetTimer { enabled, interval_ms, data_base64, target_client_id, summary_override }) => {
                        let _ = handle_timer_cmd(enabled, interval_ms, &data_base64, target_client_id, summary_override, &mut timer);
                    }
                    Some(SessionCmd::Close) | None => break,
                    Some(_) => {}
                }
            }
            res = listener.accept() => {
                match res {
                    Ok((stream, peer)) => {
                        let count = clients.lock().unwrap_or_else(|e| e.into_inner()).len();
                        if count >= profile.max_clients.max(1) {
                            emit_frame_app(
                                &app, &profile_id, &conn_id,
                                FramePayload::sys(format!("客户端数已达上限 {}，拒绝新客户端 {} 接入", profile.max_clients, peer)),
                            );
                            drop(stream);
                            continue;
                        }
                        let _ = stream.set_nodelay(true);
                        let client_id = format!("cli-{}", &Uuid::new_v4().to_string()[..8]);
                        let ip = peer.ip().to_string();
                        let port = peer.port();
                        let (ctx_tx, ctx_rx) = unbounded_channel::<ClientCmd>();
                        {
                            let mut map = clients.lock().unwrap_or_else(|e| e.into_inner());
                            map.insert(client_id.clone(), ClientEntry {
                                info: ClientInfo {
                                    id: client_id.clone(),
                                    ip: ip.clone(),
                                    port,
                                    note: String::new(),
                                    connected_at: now_ms(),
                                    rx_bytes: 0,
                                    tx_bytes: 0,
                                },
                                cmd_tx: ctx_tx,
                                is_mock: false,
                            });
                        }
                        emit_frame_app(
                            &app, &profile_id, &conn_id,
                            FramePayload::sys(format!("新客户端接入：{}:{}", ip, port)),
                        );
                        emit_clients(&app, &profile_id, &conn_id, &clients);
                        tauri::async_runtime::spawn(run_client_stream_task(
                            app.clone(),
                            profile.clone(),
                            conn_id.clone(),
                            client_id,
                            ip,
                            port,
                            stream,
                            ctx_rx,
                            clients.clone(),
                            stop_rx.clone(),
                        ));
                    }
                    Err(e) => {
                        emit_frame_app(&app, &profile_id, &conn_id, FramePayload::sys(format!("监听接入异常：{}", friendly_error(&e.to_string()))));
                        tokio::time::sleep(Duration::from_millis(200)).await;
                    }
                }
            }
            _ = proto_tick.tick() => {
                let due = timer.as_ref().map(|t| Instant::now() >= t.next_at).unwrap_or(false);
                if due {
                    let (bytes, target_cid, summary) = if let Some(t) = timer.as_mut() {
                        (t.next_frame(is_mb_tcp), t.target_client_id.clone(), t.summary_override.clone())
                    } else { (Vec::new(), None, None) };
                    if !bytes.is_empty() {
                        if let Ok(n) = tcp_server_write_targets(&clients, target_cid.as_deref(), &bytes) {
                            let label = if target_cid.is_some() {
                                summary.clone().unwrap_or_else(|| "定时单发".into())
                            } else {
                                format!("定时广播×{n}")
                            };
                            emit_frame_app(
                                &app, &profile_id, &conn_id,
                                FramePayload::data("tx", &bytes)
                                    .with_peer(Some(label), Some(target_cid.clone().unwrap_or_else(|| "broadcast".into())))
                                    .with_summary(summary),
                            );
                        }
                    }
                }
            }
            _ = tick.tick() => {
                if !clients.lock().unwrap_or_else(|e| e.into_inner()).is_empty() {
                    emit_clients(&app, &profile_id, &conn_id, &clients);
                }
            }
        }
    }

    let senders: Vec<UnboundedSender<ClientCmd>> = {
        clients.lock().unwrap_or_else(|e| e.into_inner()).values().map(|e| e.cmd_tx.clone()).collect()
    };
    for s in senders {
        let _ = s.send(ClientCmd::Disconnect);
    }
    clients.lock().unwrap_or_else(|e| e.into_inner()).clear();
    emit_clients(&app, &profile_id, &conn_id, &clients);
    emit_state(&app, &profile_id, &conn_id, "disconnected", Some("服务端监听已停止".into()));
}

#[allow(clippy::too_many_arguments)]
async fn run_client_stream_task(
    app: AppHandle,
    profile: CommProfileConfig,
    conn_id: String,
    client_id: String,
    ip: String,
    port: u16,
    stream: TcpStream,
    mut ctx_rx: UnboundedReceiver<ClientCmd>,
    clients: Arc<Mutex<HashMap<String, ClientEntry>>>,
    mut stop_rx: watch::Receiver<bool>,
) {
    let (mut reader, mut writer) = stream.into_split();
    let mut framer = Framer::mode_for_protocol(&profile.protocol, 0, false);
    let mut tick = tokio::time::interval(Duration::from_millis(10));
    let mut buf = [0u8; 8192];
    let mut reason: Option<String> = None;

    loop {
        tokio::select! {
            _ = stop_rx.changed() => break,
            cmd = ctx_rx.recv() => {
                match cmd {
                    Some(ClientCmd::Write(b)) => {
                        if let Err(e) = writer.write_all(&b).await {
                            reason = Some(format!("向 {} 写入失败：{}", ip, friendly_error(&e.to_string())));
                            break;
                        }
                    }
                    Some(ClientCmd::Disconnect) | None => {
                        reason = Some("手动断开".into());
                        break;
                    }
                }
            }
            res = reader.read(&mut buf) => {
                match res {
                    Ok(0) => {
                        reason = Some("对端主动关闭".into());
                        break;
                    }
                    Ok(n) => {
                        {
                            let mut map = clients.lock().unwrap_or_else(|e| e.into_inner());
                            if let Some(entry) = map.get_mut(&client_id) {
                                entry.info.rx_bytes += n as u64;
                            }
                        }
                        for frame in framer.push(&buf[..n]) {
                            emit_frame_app(
                                &app, &profile.id, &conn_id,
                                FramePayload::data("rx", &frame).with_peer(Some(ip.clone()), Some(client_id.clone())),
                            );
                        }
                    }
                    Err(e) => {
                        reason = Some(format!("读取错误：{}", friendly_error(&e.to_string())));
                        break;
                    }
                }
            }
            _ = tick.tick() => {
                for frame in framer.tick() {
                    emit_frame_app(
                        &app, &profile.id, &conn_id,
                        FramePayload::data("rx", &frame).with_peer(Some(ip.clone()), Some(client_id.clone())),
                    );
                }
            }
        }
    }

    let removed = {
        let mut map = clients.lock().unwrap_or_else(|e| e.into_inner());
        map.remove(&client_id)
    };
    drop(reader);
    drop(writer);
    for frame in framer.flush_all() {
        emit_frame_app(
            &app, &profile.id, &conn_id,
            FramePayload::data("rx", &frame).with_peer(Some(ip.clone()), Some(client_id.clone())),
        );
    }
    if removed.is_some() {
        emit_clients(&app, &profile.id, &conn_id, &clients);
        let tail = reason.unwrap_or_else(|| "连接结束".into());
        emit_frame_app(
            &app, &profile.id, &conn_id,
            FramePayload::sys(format!("客户端已断开：{}:{}（{}）", ip, port, tail)),
        );
    }
}

async fn run_udp_session(
    app: AppHandle,
    profile: CommProfileConfig,
    conn_id: String,
    socket: Arc<UdpSocket>,
    mut rx: UnboundedReceiver<SessionCmd>,
    mut stop_rx: watch::Receiver<bool>,
) {
    let profile_id = profile.id.clone();
    let target_addr = (profile.remote_host.as_str(), profile.remote_port);
    let target_label = format!("{}:{}", profile.remote_host, profile.remote_port);
    let mut timer: Option<TimerState> = None;
    let mut tick = tokio::time::interval(Duration::from_millis(10));
    let mut buf = [0u8; 65536];

    loop {
        tokio::select! {
            _ = stop_rx.changed() => break,
            cmd = rx.recv() => {
                match cmd {
                    Some(SessionCmd::Write { bytes, peer_label, peer_key, summary_override, reply, .. }) => {
                        match socket.send_to(&bytes, target_addr).await {
                            Ok(n) if n == bytes.len() => {
                                emit_frame_app(
                                    &app, &profile_id, &conn_id,
                                    FramePayload::data("tx", &bytes).with_peer(peer_label.or_else(|| Some(target_label.clone())), peer_key.or_else(|| Some("udp-target".into()))).with_summary(summary_override),
                                );
                                let _ = reply.send(Ok(()));
                            }
                            Ok(n) => {
                                let msg = format!("UDP 仅发出 {n}/{} 字节", bytes.len());
                                let _ = reply.send(Err(msg));
                            }
                            Err(e) => {
                                let msg = friendly_error(&e.to_string());
                                let _ = reply.send(Err(msg));
                            }
                        }
                    }
                    Some(SessionCmd::SetTimer { enabled, interval_ms, data_base64, target_client_id, summary_override }) => {
                        let _ = handle_timer_cmd(enabled, interval_ms, &data_base64, target_client_id, summary_override, &mut timer);
                    }
                    Some(SessionCmd::Close) | None => break,
                    Some(_) => {}
                }
            }
            res = socket.recv_from(&mut buf) => {
                match res {
                    Ok((n, peer)) => {
                        emit_frame_app(
                            &app, &profile_id, &conn_id,
                            FramePayload::data("rx", &buf[..n]).with_peer(Some(peer.to_string()), Some(format!("udp:{peer}"))),
                        );
                    }
                    Err(e) => {
                        emit_frame_app(&app, &profile_id, &conn_id, FramePayload::sys(format!("UDP 接收异常：{}", friendly_error(&e.to_string()))));
                    }
                }
            }
            _ = tick.tick() => {
                let due = timer.as_ref().map(|t| Instant::now() >= t.next_at).unwrap_or(false);
                if due {
                    let (bytes, summary) = if let Some(t) = timer.as_mut() {
                        (t.next_frame(false), t.summary_override.clone())
                    } else { (Vec::new(), None) };
                    if !bytes.is_empty() && socket.send_to(&bytes, target_addr).await.is_ok() {
                        emit_frame_app(
                            &app, &profile_id, &conn_id,
                            FramePayload::data("tx", &bytes).with_peer(Some(target_label.clone()), Some("udp-target".into())).with_summary(summary),
                        );
                    }
                }
            }
        }
    }
    emit_state(&app, &profile_id, &conn_id, "disconnected", Some("UDP 通道已关闭".into()));
}
