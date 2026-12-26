use std::collections::VecDeque;
use std::time::{Duration, Instant};

pub fn crc16_modbus(data: &[u8]) -> u16 {
    let mut crc: u16 = 0xFFFF;
    for &b in data {
        crc ^= b as u16;
        for _ in 0..8 {
            if crc & 1 != 0 {
                crc = (crc >> 1) ^ 0xA001;
            } else {
                crc >>= 1;
            }
        }
    }
    crc
}

pub fn crc16_ok(frame: &[u8]) -> bool {
    if frame.len() < 4 {
        return false;
    }
    let want = crc16_modbus(&frame[..frame.len() - 2]);
    let lo = frame[frame.len() - 2] as u16;
    let hi = frame[frame.len() - 1] as u16;
    (lo | (hi << 8)) == want
}

#[derive(Debug, Clone)]
pub enum FramerMode {
    ModbusTcp,
    ModbusRtu { gap: Duration },
    Raw { gap: Duration },
}

/// 字节流成帧器：负责把串口/TCP read 到的字节流切成完整逻辑帧。
/// 只处理分帧，不做业务解析（解析由前端 commProtocol.ts 统一负责）。
pub struct Framer {
    mode: FramerMode,
    buf: VecDeque<u8>,
    last_rx: Instant,
}

const MAX_MBAP_LEN: usize = 254; // 协议 ID(2) + 长度(2) + 单元 ID(1) + PDU(<=253)

impl Framer {
    pub fn new(mode: FramerMode) -> Self {
        Self {
            mode,
            buf: VecDeque::new(),
            last_rx: Instant::now(),
        }
    }

    pub fn mode_for_protocol(protocol: &str, baud: u32, is_datagram: bool) -> Self {
        if is_datagram {
            return Self::new(FramerMode::Raw {
                gap: Duration::from_millis(20),
            });
        }
        match protocol {
            "modbus-tcp" => Self::new(FramerMode::ModbusTcp),
            "modbus-rtu" => {
                // RTU 3.5 字符间隔；最小 4ms 兼容低波特率串口，最高 40ms 封顶
                let ms = (3.5 * 11.0 * 1000.0 / baud.max(1) as f64).ceil();
                let gap = Duration::from_millis(ms.clamp(4.0, 40.0) as u64);
                Self::new(FramerMode::ModbusRtu { gap })
            }
            _ => Self::new(FramerMode::Raw {
                gap: Duration::from_millis(20),
            }),
        }
    }

    /// 输入新收到的字节，立即返回已成完整帧的字节包（MBAP 按长度、RTU 优先按 CRC 命中长度）。
    pub fn push(&mut self, data: &[u8]) -> Vec<Vec<u8>> {
        if data.is_empty() {
            return Vec::new();
        }
        self.last_rx = Instant::now();
        for &b in data {
            self.buf.push_back(b);
        }
        self.extract(false)
    }

    /// 定时调用：按静默间隔把残余缓冲（半包、非标准帧、原始透传短包）吐出。
    pub fn tick(&mut self) -> Vec<Vec<u8>> {
        self.extract(true)
    }

    /// 连接结束/切换前强制把剩余字节全部吐出。
    pub fn flush_all(&mut self) -> Vec<Vec<u8>> {
        self.drain_all_vec()
    }

    fn drain_all_vec(&mut self) -> Vec<Vec<u8>> {
        if self.buf.is_empty() {
            return Vec::new();
        }
        let n = self.buf.len();
        vec![self.buf.drain(..n).collect()]
    }

    fn extract(&mut self, check_gap: bool) -> Vec<Vec<u8>> {
        let mut out: Vec<Vec<u8>> = Vec::new();
        let mode = self.mode.clone();
        match mode {
            FramerMode::ModbusTcp => {
                loop {
                    if self.buf.len() < 7 {
                        break;
                    }
                    let mut h = [0u8; 6];
                    for (i, b) in self.buf.iter().take(6).enumerate() {
                        h[i] = *b;
                    }
                    let proto = ((h[2] as usize) << 8) | h[3] as usize;
                    let plen = ((h[4] as usize) << 8) | h[5] as usize;
                    if proto != 0 || !(2..=MAX_MBAP_LEN).contains(&plen) {
                        // 非法 MBAP 头：丢 1 字节重新同步，避免粘包垃圾卡死后续帧
                        self.buf.pop_front();
                        continue;
                    }
                    let total = 6 + plen;
                    if self.buf.len() < total {
                        break;
                    }
                    let frame: Vec<u8> = self.buf.drain(..total).collect();
                    out.push(frame);
                    if out.len() >= 500 {
                        break;
                    }
                }
                // 缓冲防爆上限 64KB
                if self.buf.len() > 65_536 {
                    let drop_n = self.buf.len() - 16_384;
                    self.buf.drain(..drop_n);
                }
            }
            FramerMode::ModbusRtu { gap } => {                loop {
                    if self.buf.len() < 4 {
                        break;
                    }
                    let snapshot: Vec<u8> = self.buf.iter().take(256).copied().collect();
                    let mut matched: Option<usize> = None;
                    for cand in rtu_candidate_lengths(&snapshot) {
                        if cand >= 4 && cand <= snapshot.len() && crc16_ok(&snapshot[..cand]) {
                            matched = Some(cand);
                            break;
                        }
                    }
                    if let Some(len) = matched {
                        out.push(self.buf.drain(..len).collect());
                        continue;
                    }
                    // 未匹配到完整 CRC 帧：等待静默间隔吐出残余，防止垃圾无限堆积
                    if self.buf.len() >= 512 {
                        out.extend(self.drain_all_vec());
                        break;
                    }
                    break;
                }
                if check_gap && !self.buf.is_empty() && self.last_rx.elapsed() >= gap {
                    out.extend(self.drain_all_vec());
                }
            }
            FramerMode::Raw { gap } => {
                while self.buf.len() >= 2048 {
                    out.push(self.buf.drain(..2048).collect());
                }
                if check_gap && !self.buf.is_empty() && self.last_rx.elapsed() >= gap {
                    out.extend(self.drain_all_vec());
                }
            }
        }
        out
    }
}

fn rtu_candidate_lengths(buf: &[u8]) -> Vec<usize> {
    if buf.len() < 2 {
        return Vec::new();
    }
    let fc = buf[1];
    if fc & 0x80 != 0 {
        return vec![5];
    }
    let bc = buf.get(2).copied().unwrap_or(0) as usize;
    match fc {
        0x01..=0x04 => {
            if (1..=64).contains(&bc) {
                vec![5 + bc, 8]
            } else {
                vec![8, 5 + bc]
            }
        }
        0x05 | 0x06 => vec![8],
        0x0F | 0x10 => vec![9 + bc, 8],
        _ => vec![8, 5 + bc, 5],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn append_crc(data: &[u8]) -> Vec<u8> {
        let c = crc16_modbus(data);
        let mut v = data.to_vec();
        v.push((c & 0xff) as u8);
        v.push((c >> 8) as u8);
        v
    }

    #[test]
    fn crc_known_vectors() {
        // 01 03 00 00 00 0A 的标准 CRC 为 0xCDC5（线上字节 C5 CD）
        assert_eq!(crc16_modbus(&[0x01, 0x03, 0x00, 0x00, 0x00, 0x0A]), 0xCDC5);
        assert!(crc16_ok(&[0x01, 0x03, 0x00, 0x00, 0x00, 0x0A, 0xC5, 0xCD]));
        assert!(!crc16_ok(&[0x01, 0x03, 0x00, 0x00, 0x00, 0x0A, 0x00, 0x00]));
    }

    #[test]
    fn modbus_tcp_handles_fragment_and_sticky() {
        let mut f = Framer::new(FramerMode::ModbusTcp);
        let a = vec![0x00, 0x01, 0x00, 0x00, 0x00, 0x06, 0x01, 0x03, 0x00, 0x00, 0x00, 0x04];
        let b = vec![0x00, 0x02, 0x00, 0x00, 0x00, 0x05, 0x01, 0x03, 0x02, 0x01, 0x90];
        let mut both = a.clone();
        both.extend_from_slice(&b);

        // 半包：只给 5 字节不应出帧
        assert!(f.push(&both[..5]).is_empty());
        // 补齐第一帧 + 部分第二帧：应只出第一帧
        assert_eq!(f.push(&both[5..16]).len(), 1);
        // 补齐剩余第二帧：出第二帧
        assert_eq!(f.push(&both[16..]).len(), 1);
    }

    #[test]
    fn modbus_tcp_resyncs_on_garbage() {
        let mut f = Framer::new(FramerMode::ModbusTcp);
        let mut junk = vec![0xff, 0xff, 0x99];
        junk.extend_from_slice(&[0x00, 0x01, 0x00, 0x00, 0x00, 0x04, 0x01, 0x03, 0x01, 0x00]);
        let out = f.push(&junk);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].len(), 10);
    }

    #[test]
    fn modbus_rtu_splits_requests_and_responses() {
        let mut f = Framer::new(FramerMode::ModbusRtu {
            gap: Duration::from_millis(4),
        });
        let req = append_crc(&[0x01, 0x03, 0x00, 0x00, 0x00, 0x04]); // 8 字节
        let rsp = append_crc(&[0x01, 0x03, 0x02, 0x12, 0x34]); // 7 字节
        let exc = append_crc(&[0x01, 0x83, 0x02]); // 5 字节异常帧
        let mut stream = req.clone();
        stream.extend_from_slice(&rsp);
        stream.extend_from_slice(&exc);

        // 拆成两次到达（模拟半包）
        let out1 = f.push(&stream[..9]);
        assert_eq!(out1, vec![req.clone()]);
        let out2 = f.push(&stream[9..]);
        assert_eq!(out2, vec![rsp, exc]);
    }

    #[test]
    fn raw_flushes_on_quiet_gap() {
        std::thread::sleep(Duration::from_millis(2));
        let mut f = Framer::new(FramerMode::Raw {
            gap: Duration::from_millis(2),
        });
        assert!(f.push(b"hello").is_empty());
        std::thread::sleep(Duration::from_millis(4));
        assert_eq!(f.tick(), vec![b"hello".to_vec()]);
        assert!(f.tick().is_empty());
    }
}
