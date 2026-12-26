use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, State};

use super::framing::{crc16_modbus, Framer};
use super::manager::{
    disconnect_client_inner, emit_clients, emit_state, set_session_lines, set_session_timer,
    stop_session_inner, write_session, ClientEntry, CommManager,
};
use super::types::{
    b64_decode, CommProfileConfig, ConnectResp, FramePayload, SerialPortInfoDto,
};
use super::manager::connect_profile;

#[tauri::command(rename_all = "camelCase")]
pub async fn comm_connect(
    app: AppHandle,
    manager: State<'_, CommManager>,
    profile: CommProfileConfig,
) -> Result<ConnectResp, String> {
    connect_profile(app, manager.inner(), profile).await
}

#[tauri::command(rename_all = "camelCase")]
pub fn comm_disconnect(
    manager: State<'_, CommManager>,
    profile_id: String,
) -> Result<(), String> {
    stop_session_inner(manager.inner(), &profile_id);
    Ok(())
}

#[tauri::command(rename_all = "camelCase")]
pub async fn comm_write(
    manager: State<'_, CommManager>,
    profile_id: String,
    data_base64: String,
    target_client_id: Option<String>,
    peer_label: Option<String>,
    peer_key: Option<String>,
    summary_override: Option<String>,
) -> Result<(), String> {
    let bytes = b64_decode(&data_base64)?;
    if bytes.is_empty() {
        return Err("发送内容为空".into());
    }
    let rx = write_session(
        manager.inner(),
        &profile_id,
        bytes,
        target_client_id,
        peer_label,
        peer_key,
        summary_override,
    )?;
    match tokio::time::timeout(Duration::from_secs(4), rx).await {
        Ok(Ok(res)) => res,
        Ok(Err(_)) => Err("会话后台已退出，发送取消".into()),
        Err(_) => Err("发送超时（4 秒未完成写入）".into()),
    }
}

#[tauri::command(rename_all = "camelCase")]
pub fn comm_set_serial_lines(
    manager: State<'_, CommManager>,
    profile_id: String,
    dtr: bool,
    rts: bool,
) -> Result<(), String> {
    set_session_lines(manager.inner(), &profile_id, dtr, rts)
}

#[tauri::command(rename_all = "camelCase")]
pub fn comm_set_timer(
    manager: State<'_, CommManager>,
    profile_id: String,
    enabled: bool,
    interval_ms: u64,
    data_base64: String,
    target_client_id: Option<String>,
    summary_override: Option<String>,
) -> Result<(), String> {
    set_session_timer(
        manager.inner(),
        &profile_id,
        enabled,
        interval_ms,
        data_base64,
        target_client_id,
        summary_override,
    )
}

#[tauri::command(rename_all = "camelCase")]
pub fn comm_disconnect_client(
    app: AppHandle,
    manager: State<'_, CommManager>,
    profile_id: String,
    client_id: String,
) -> Result<(), String> {
    disconnect_client_inner(&app, manager.inner(), &profile_id, &client_id)
}

#[tauri::command]
pub fn comm_serial_ports() -> Result<Vec<SerialPortInfoDto>, String> {
    let ports = serialport::available_ports().map_err(|e| format!("读取串口列表失败: {e}"))?;
    let mut list: Vec<SerialPortInfoDto> = ports
        .into_iter()
        .map(|p| {
            let description = match &p.port_type {
                serialport::SerialPortType::UsbPort(info) => info
                    .product
                    .clone()
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| format!("USB 串口 (VID:{:04X} PID:{:04X})", info.vid, info.pid)),
                serialport::SerialPortType::BluetoothPort => "蓝牙串口".to_string(),
                serialport::SerialPortType::PciPort => "PCI 串口".to_string(),
                _ => "本机串口".to_string(),
            };
            SerialPortInfoDto {
                name: p.port_name,
                description,
            }
        })
        .collect();
    list.sort_by_key(|p| {
        let num: u32 = p
            .name
            .trim_start_matches(|c: char| !c.is_ascii_digit())
            .parse()
            .unwrap_or(u32::MAX);
        (num, p.name.clone())
    });
    Ok(list)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SimReply {
    pub ok: bool,
    pub message: String,
}

/// 调试工具：往真实事件管道里注入测试帧 / 模拟客户端，验证前端解析与筛选，不伪造真实设备应答
#[tauri::command(rename_all = "camelCase")]
pub fn comm_simulate(
    app: AppHandle,
    manager: State<'_, CommManager>,
    profile_id: String,
    scenario: String,
    protocol: String,
    unit_id: u8,
) -> Result<SimReply, String> {
    let (conn_id, has_session, clients) = {
        let map = manager.inner().sessions.lock();
        match map.get(&profile_id) {
            Some(h) => (h.conn_id.clone(), true, Some(h.clients.clone())),
            None => ("__sim__".to_string(), false, None),
        }
    };

    match scenario.as_str() {
        "drop" => {
            if !has_session {
                return Err("当前会话未在运行，无需断连测试".into());
            }
            stop_session_inner(manager.inner(), &profile_id);
            emit_state(&app, &profile_id, &conn_id, "disconnected", Some("模拟断连测试：已断开连接".into()));
            Ok(SimReply {
                ok: true,
                message: "已断开当前连接（点击「重连」恢复）".into(),
            })
        }
        "crc-error" => {
            let bytes = vec![unit_id, 0x03, 0x02, 0x12, 0x34, 0x00, 0x00];
            let mut frame = FramePayload::data("rx", &bytes);
            if protocol != "modbus-rtu" {
                frame.summary_override = Some("CRC 错误测试帧（非 RTU 协议，仅作原始字节展示）".into());
            }
            manager.inner().emit_frame(&profile_id, &conn_id, frame);
            Ok(SimReply { ok: true, message: "已注入一帧 CRC 错误数据".into() })
        }
        "mb-error" => {
            let bytes = if protocol == "modbus-tcp" {
                vec![0x00, 0x21, 0x00, 0x00, 0x00, 0x03, unit_id, 0x83, 0x03]
            } else {
                let body = vec![unit_id, 0x83, 0x03];
                let c = crc16_modbus(&body);
                vec![body[0], body[1], body[2], (c & 0xff) as u8, (c >> 8) as u8]
            };
            manager.inner().emit_frame(&profile_id, &conn_id, FramePayload::data("rx", &bytes));
            Ok(SimReply { ok: true, message: "已注入 Modbus 异常响应帧".into() })
        }
        "fragment" => {
            let f1 = vec![0x00, 0x31, 0x00, 0x00, 0x00, 0x05, unit_id, 0x03, 0x02, 0x00, 0x64];
            let f2 = vec![0x00, 0x32, 0x00, 0x00, 0x00, 0x05, unit_id, 0x03, 0x02, 0x01, 0xf4];
            manager.inner().emit_frame(&profile_id, &conn_id, FramePayload::data("rx", &f1));
            manager.inner().emit_frame(&profile_id, &conn_id, FramePayload::data("rx", &f2));
            // 顺便校验后端成帧器对「两帧粘连字节流」切分正确
            let mut stream = f1.clone();
            stream.extend_from_slice(&f2);
            let mut framer = Framer::mode_for_protocol("modbus-tcp", 0, false);
            let split = framer.push(&stream);
            let msg = if split.len() == 2 {
                "已注入 2 条连续响应帧（后端成帧器 MBAP 切分校验通过）".to_string()
            } else {
                format!("后端 MBAP 切分异常：切出 {} 段", split.len())
            };
            manager.inner().emit_frame(&profile_id, &conn_id, FramePayload::sys(msg.clone()));
            Ok(SimReply { ok: true, message: msg })
        }
        "client-join" => {
            let clients_arc = clients.ok_or_else(|| "请先启动 TCP 服务端监听".to_string())?;
            let (cid, new_ip, new_port) = {
                let mut map = clients_arc.lock().unwrap_or_else(|e| e.into_inner());
                let max_ip = map
                    .values()
                    .filter_map(|e| e.info.ip.split('.').last()?.parse::<u32>().ok())
                    .max()
                    .unwrap_or(108);
                let ip = format!("192.168.1.{}", (max_ip + 1).min(240));
                let port = 52000 + ((map.len() as u16) % 900);
                let id = format!("mock-cli-{}", &uuid::Uuid::new_v4().to_string()[..6]);
                let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<super::manager::ClientCmd>();
                // 后台任务排空发往模拟客户端的写入消息，避免队列无限积压
                tauri::async_runtime::spawn(async move {
                    while rx.recv().await.is_some() {}
                });
                map.insert(
                    id.clone(),
                    ClientEntry {
                        info: super::types::ClientInfo {
                            id: id.clone(),
                            ip: ip.clone(),
                            port,
                            note: "模拟客户端".into(),
                            connected_at: super::types::now_ms(),
                            rx_bytes: 0,
                            tx_bytes: 0,
                        },
                        cmd_tx: tx,
                        is_mock: true,
                    },
                );
                (id, ip, port)
            };
            let _ = cid;
            emit_clients(&app, &profile_id, &conn_id, &clients_arc);
            manager.inner().emit_frame(
                &profile_id,
                &conn_id,
                FramePayload::sys(format!("新客户端接入：{}:{}（模拟）", new_ip, new_port)),
            );
            Ok(SimReply { ok: true, message: format!("模拟客户端 {} 已加入列表", new_ip) })
        }
        _ => Err("未知的模拟场景".into()),
    }
}
