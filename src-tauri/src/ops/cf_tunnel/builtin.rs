use crate::account::request_json;
use parking_lot::Mutex;
use reqwest::Method;
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

const CACHE_TTL: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DomainOption {
    pub id: u64,
    pub name: String,
    pub domain: String,
    pub is_default: bool,
}

struct DomainCache {
    loaded_at: Instant,
    items: Vec<DomainOption>,
}

static CACHE: Mutex<Option<DomainCache>> = Mutex::new(None);

pub async fn list_domain_options() -> Result<Vec<DomainOption>, String> {
    {
        let guard = CACHE.lock();
        if let Some(cache) = guard.as_ref() {
            if cache.loaded_at.elapsed() < CACHE_TTL && !cache.items.is_empty() {
                return Ok(cache.items.clone());
            }
        }
    }
    let items: Vec<DomainOption> =
        request_json(Method::GET, "/api/cloud/tunnel/domains", None, None)
            .await
            .map_err(|_| "穿透服务暂不可用，请稍后重试".to_string())?;
    if items.is_empty() {
        return Err("穿透服务暂不可用，请稍后重试".into());
    }
    *CACHE.lock() = Some(DomainCache {
        loaded_at: Instant::now(),
        items: items.clone(),
    });
    Ok(items)
}