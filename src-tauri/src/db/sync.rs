use rusqlite::{params, params_from_iter, Connection, ToSql};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnqueueChangeInput {
    pub entity: String,
    pub entity_id: String,
    pub operation: String,
    pub user_id: String,
    pub device_id: String,
    pub version: i64,
    pub payload: Value,
    pub max_retries: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncQueueItemRecord {
    pub id: String,
    pub idempotency_key: String,
    pub entity: String,
    pub entity_id: String,
    pub operation: String,
    pub user_id: String,
    pub device_id: String,
    pub version: i64,
    pub payload: Value,
    pub status: String,
    pub retry_count: i64,
    pub max_retries: i64,
    pub next_retry_at: Option<String>,
    pub last_attempted_at: Option<String>,
    pub error_details: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatermarkRecord {
    pub entity: String,
    pub last_synced_position: String,
    pub last_synced_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictInput {
    pub entity: String,
    pub entity_id: String,
    pub local_record: Value,
    pub remote_record: Value,
    pub resolution_strategy: String,
    pub resolved_record: Option<Value>,
    pub conflict_details: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncQueueSummary {
    pub total_pending: i64,
    pub total_processing: i64,
    pub total_synced: i64,
    pub total_retryable_failures: i64,
    pub total_permanent_failures: i64,
    pub is_stale_device: bool,
}

pub fn enqueue_change(conn: &Connection, input: EnqueueChangeInput) -> Result<SyncQueueItemRecord, String> {
    let now: String = conn
        .query_row("SELECT strftime('%Y-%m-%dT%H:%M:%SZ', 'now')", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;

    let idempotency_key = format!("{}:{}:{}:{}", input.entity, input.entity_id, input.operation, input.version);
    let id = format!("queue_{}_{}", &now.replace(['-', ':', 'T', 'Z'], ""), idempotency_key.replace([':', '.', ' '], "_"));
    let payload_str = serde_json::to_string(&input.payload).map_err(|e| e.to_string())?;
    let max_retries = input.max_retries.unwrap_or(5);

    // Upsert on idempotency_key prevents duplicate entries upon retry
    let sql = r#"
    INSERT INTO sync_queue (
        id, idempotency_key, entity, entity_id, operation,
        user_id, device_id, version, payload, status,
        retry_count, max_retries, created_at, updated_at
    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'pending', 0, ?10, ?11, ?11)
    ON CONFLICT(idempotency_key) DO UPDATE SET
        payload = excluded.payload,
        updated_at = excluded.updated_at
    RETURNING id, idempotency_key, entity, entity_id, operation, user_id, device_id,
              version, payload, status, retry_count, max_retries, next_retry_at,
              last_attempted_at, error_details, created_at, updated_at
    "#;

    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let record = stmt.query_row(
        params![
            id, idempotency_key, input.entity, input.entity_id, input.operation,
            input.user_id, input.device_id, input.version, payload_str, max_retries, now
        ],
        |row| {
            let p_str: String = row.get(8)?;
            let p_val: Value = serde_json::from_str(&p_str).unwrap_or(Value::Null);
            Ok(SyncQueueItemRecord {
                id: row.get(0)?,
                idempotency_key: row.get(1)?,
                entity: row.get(2)?,
                entity_id: row.get(3)?,
                operation: row.get(4)?,
                user_id: row.get(5)?,
                device_id: row.get(6)?,
                version: row.get(7)?,
                payload: p_val,
                status: row.get(9)?,
                retry_count: row.get(10)?,
                max_retries: row.get(11)?,
                next_retry_at: row.get(12)?,
                last_attempted_at: row.get(13)?,
                error_details: row.get(14)?,
                created_at: row.get(15)?,
                updated_at: row.get(16)?,
            })
        },
    ).map_err(|e| format!("Failed to enqueue sync change: {}", e))?;

    Ok(record)
}

pub fn get_next_batch(conn: &Connection, batch_size: i64) -> Result<Vec<SyncQueueItemRecord>, String> {
    let now: String = conn
        .query_row("SELECT strftime('%Y-%m-%dT%H:%M:%SZ', 'now')", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;

    let sql = r#"
    SELECT id, idempotency_key, entity, entity_id, operation, user_id, device_id,
           version, payload, status, retry_count, max_retries, next_retry_at,
           last_attempted_at, error_details, created_at, updated_at
    FROM sync_queue
    WHERE status = 'pending'
       OR (status = 'retryable_failure' AND (next_retry_at IS NULL OR next_retry_at <= ?1))
    ORDER BY created_at ASC
    LIMIT ?2
    "#;

    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let rows = stmt.query_map(params![now, batch_size], |row| {
        let p_str: String = row.get(8)?;
        let p_val: Value = serde_json::from_str(&p_str).unwrap_or(Value::Null);
        Ok(SyncQueueItemRecord {
            id: row.get(0)?,
            idempotency_key: row.get(1)?,
            entity: row.get(2)?,
            entity_id: row.get(3)?,
            operation: row.get(4)?,
            user_id: row.get(5)?,
            device_id: row.get(6)?,
            version: row.get(7)?,
            payload: p_val,
            status: row.get(9)?,
            retry_count: row.get(10)?,
            max_retries: row.get(11)?,
            next_retry_at: row.get(12)?,
            last_attempted_at: row.get(13)?,
            error_details: row.get(14)?,
            created_at: row.get(15)?,
            updated_at: row.get(16)?,
        })
    }).map_err(|e| e.to_string())?;

    let mut results = Vec::new();
    for r in rows {
        results.push(r.map_err(|e| e.to_string())?);
    }
    Ok(results)
}

pub fn mark_processing(conn: &Connection, ids: &[String]) -> Result<(), String> {
    if ids.is_empty() {
        return Ok(());
    }

    let now: String = conn
        .query_row("SELECT strftime('%Y-%m-%dT%H:%M:%SZ', 'now')", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;

    let mut placeholders = Vec::new();
    let mut params: Vec<Box<dyn ToSql>> = Vec::new();
    params.push(Box::new(now));

    for id in ids {
        params.push(Box::new(id.clone()));
        placeholders.push(format!("?{}", params.len()));
    }

    let sql = format!(
        "UPDATE sync_queue SET status = 'processing', last_attempted_at = ?1, updated_at = ?1 WHERE id IN ({})",
        placeholders.join(", ")
    );

    let param_refs: Vec<&dyn ToSql> = params.iter().map(|b| b.as_ref()).collect();
    conn.execute(&sql, params_from_iter(param_refs))
        .map_err(|e| format!("Failed to mark items processing: {}", e))?;

    Ok(())
}

pub fn acknowledge_sync(conn: &Connection, ids: &[String], synced_at: &str) -> Result<(), String> {
    if ids.is_empty() {
        return Ok(());
    }

    let mut placeholders = Vec::new();
    let mut params: Vec<Box<dyn ToSql>> = Vec::new();
    params.push(Box::new(synced_at.to_string()));

    for id in ids {
        params.push(Box::new(id.clone()));
        placeholders.push(format!("?{}", params.len()));
    }

    let sql = format!(
        "UPDATE sync_queue SET status = 'synced', updated_at = ?1 WHERE id IN ({})",
        placeholders.join(", ")
    );

    let param_refs: Vec<&dyn ToSql> = params.iter().map(|b| b.as_ref()).collect();
    conn.execute(&sql, params_from_iter(param_refs))
        .map_err(|e| format!("Failed to acknowledge sync queue items: {}", e))?;

    Ok(())
}

pub fn record_failure(
    conn: &Connection,
    id: &str,
    error: &str,
    is_permanent: bool,
) -> Result<(), String> {
    let now: String = conn
        .query_row("SELECT strftime('%Y-%m-%dT%H:%M:%SZ', 'now')", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;

    let (current_retries, max_retries): (i64, i64) = conn
        .query_row(
            "SELECT retry_count, max_retries FROM sync_queue WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|e| format!("Queue item '{}' not found: {}", id, e))?;

    let next_retry_count = current_retries + 1;
    let should_be_permanent = is_permanent || next_retry_count >= max_retries;

    if should_be_permanent {
        let sql = r#"
        UPDATE sync_queue
        SET status = 'permanent_failure',
            retry_count = ?1,
            error_details = ?2,
            updated_at = ?3
        WHERE id = ?4
        "#;
        conn.execute(sql, params![next_retry_count, error, now, id])
            .map_err(|e| e.to_string())?;
    } else {
        // Exponential backoff in seconds: 2^retry * 2, capped at 300s
        let delay_seconds = std::cmp::min((1 << next_retry_count) * 2, 300);
        let next_retry_at: String = conn
            .query_row(
                "SELECT strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?1)",
                params![format!("+{} seconds", delay_seconds)],
                |r| r.get(0),
            )
            .unwrap_or_else(|_| now.clone());

        let sql = r#"
        UPDATE sync_queue
        SET status = 'retryable_failure',
            retry_count = ?1,
            next_retry_at = ?2,
            error_details = ?3,
            updated_at = ?4
        WHERE id = ?5
        "#;
        conn.execute(sql, params![next_retry_count, next_retry_at, error, now, id])
            .map_err(|e| e.to_string())?;
    }

    Ok(())
}

pub fn get_watermarks(conn: &Connection) -> Result<Vec<WatermarkRecord>, String> {
    let mut stmt = conn
        .prepare("SELECT entity, last_synced_position, last_synced_at FROM sync_watermarks")
        .map_err(|e| e.to_string())?;

    let rows = stmt.query_map([], |row| {
        Ok(WatermarkRecord {
            entity: row.get(0)?,
            last_synced_position: row.get(1)?,
            last_synced_at: row.get(2)?,
        })
    }).map_err(|e| e.to_string())?;

    let mut results = Vec::new();
    for r in rows {
        results.push(r.map_err(|e| e.to_string())?);
    }
    Ok(results)
}

pub fn update_watermark(
    conn: &Connection,
    entity: &str,
    position: &str,
    synced_at: Option<String>,
) -> Result<(), String> {
    let now: String = if let Some(s) = synced_at {
        s
    } else {
        conn.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%SZ', 'now')", [], |r| r.get(0))
            .map_err(|e| e.to_string())?
    };

    let sql = r#"
    INSERT INTO sync_watermarks (entity, last_synced_position, last_synced_at)
    VALUES (?1, ?2, ?3)
    ON CONFLICT(entity) DO UPDATE SET
        last_synced_position = excluded.last_synced_position,
        last_synced_at = excluded.last_synced_at
    "#;

    conn.execute(sql, params![entity, position, now])
        .map_err(|e| format!("Failed to update watermark: {}", e))?;

    Ok(())
}

pub fn record_conflict(conn: &Connection, input: ConflictInput) -> Result<String, String> {
    let now: String = conn
        .query_row("SELECT strftime('%Y-%m-%dT%H:%M:%SZ', 'now')", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;

    let id = format!("conflict_{}", &now.replace(['-', ':', 'T', 'Z'], ""));
    let local_str = serde_json::to_string(&input.local_record).unwrap_or_default();
    let remote_str = serde_json::to_string(&input.remote_record).unwrap_or_default();
    let resolved_str = input.resolved_record.as_ref().map(|v| serde_json::to_string(v).unwrap_or_default());

    let sql = r#"
    INSERT INTO sync_conflicts (
        id, entity, entity_id, local_record, remote_record,
        resolution_strategy, resolved_record, conflict_details, occurred_at
    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
    "#;

    conn.execute(
        sql,
        params![
            id, input.entity, input.entity_id, local_str, remote_str,
            input.resolution_strategy, resolved_str, input.conflict_details, now
        ],
    ).map_err(|e| format!("Failed to record conflict: {}", e))?;

    Ok(id)
}

pub fn recover_processing_items(conn: &Connection) -> Result<i64, String> {
    let now: String = conn
        .query_row("SELECT strftime('%Y-%m-%dT%H:%M:%SZ', 'now')", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;

    let sql = "UPDATE sync_queue SET status = 'pending', updated_at = ?1 WHERE status = 'processing'";
    let affected = conn.execute(sql, params![now])
        .map_err(|e| format!("Failed to recover processing items: {}", e))?;

    Ok(affected as i64)
}

pub fn get_queue_summary(conn: &Connection) -> Result<SyncQueueSummary, String> {
    let total_pending: i64 = conn
        .query_row("SELECT COUNT(*) FROM sync_queue WHERE status = 'pending'", [], |r| r.get(0))
        .unwrap_or(0);
    let total_processing: i64 = conn
        .query_row("SELECT COUNT(*) FROM sync_queue WHERE status = 'processing'", [], |r| r.get(0))
        .unwrap_or(0);
    let total_synced: i64 = conn
        .query_row("SELECT COUNT(*) FROM sync_queue WHERE status = 'synced'", [], |r| r.get(0))
        .unwrap_or(0);
    let total_retryable: i64 = conn
        .query_row("SELECT COUNT(*) FROM sync_queue WHERE status = 'retryable_failure'", [], |r| r.get(0))
        .unwrap_or(0);
    let total_permanent: i64 = conn
        .query_row("SELECT COUNT(*) FROM sync_queue WHERE status = 'permanent_failure'", [], |r| r.get(0))
        .unwrap_or(0);

    // Check device staleness (> 30 days since latest sync or heartbeat)
    let is_stale: bool = conn
        .query_row(
            r#"
            SELECT CASE
                WHEN MAX(last_synced_at) IS NULL THEN 0
                WHEN julianday('now') - julianday(MAX(last_synced_at)) > 30 THEN 1
                ELSE 0
            END FROM sync_watermarks
            "#,
            [],
            |r| r.get(0),
        )
        .unwrap_or(false);

    Ok(SyncQueueSummary {
        total_pending,
        total_processing,
        total_synced,
        total_retryable_failures: total_retryable,
        total_permanent_failures: total_permanent,
        is_stale_device: is_stale,
    })
}
