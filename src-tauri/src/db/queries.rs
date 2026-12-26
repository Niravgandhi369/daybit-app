use rusqlite::{params, params_from_iter, Connection, Row, ToSql, Transaction};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

/// Approved 14 Daybit persistent entities + cycle baseline + domain observations
pub const VALID_ENTITIES: &[&str] = &[
    "devices",
    "browser_installations",
    "tracking_settings",
    "daily_app_aggregates",
    "daily_domain_aggregates",
    "daily_idle_aggregates",
    "manual_activity_entries",
    "activity_sessions",
    "idle_sessions",
    "classification_rules",
    "saved_reports",
    "study_resources",
    "study_sessions",
    "study_goals",
    "study_timer_state",
    "cycle_configurations",
    "active_cycle_deltas",
    "goal_achievement_events",
    "daily_domain_observations",
    "notification_events",
];

pub fn validate_entity(entity: &str) -> Result<&'static str, String> {
    for &e in VALID_ENTITIES {
        if e == entity {
            return Ok(e);
        }
    }
    Err(format!("Invalid entity name: '{}'. Not an approved Daybit persistent entity.", entity))
}

pub fn camel_to_snake(name: &str) -> String {
    let mut result = String::with_capacity(name.len() + 4);
    for (i, c) in name.chars().enumerate() {
        if c.is_uppercase() {
            if i > 0 {
                result.push('_');
            }
            result.extend(c.to_lowercase());
        } else {
            result.push(c);
        }
    }
    result
}

pub fn snake_to_camel(name: &str) -> String {
    let mut result = String::with_capacity(name.len());
    let mut uppercase_next = false;
    for c in name.chars() {
        if c == '_' {
            uppercase_next = true;
        } else if uppercase_next {
            result.extend(c.to_uppercase());
            uppercase_next = false;
        } else {
            result.push(c);
        }
    }
    result
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuerySpec {
    pub filter: Option<Map<String, Value>>,
    pub include_deleted: Option<bool>,
    pub order_by: Option<OrderBySpec>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrderBySpec {
    pub field: String,
    pub direction: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldTimestampWatermark {
    pub field_name: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum TransactionOp {
    Insert { entity: String, record: Value },
    Update { entity: String, id: String, patch: Value },
    SoftDelete { entity: String, id: String },
    Restore { entity: String, id: String },
}

pub fn get_utc_now(conn: &Connection) -> String {
    conn.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%SZ', 'now')", [], |r| r.get(0))
        .unwrap_or_else(|_| "1970-01-01T00:00:00Z".to_string())
}

pub fn row_to_json(row: &Row, column_names: &[String]) -> Result<Value, String> {
    let mut map = Map::new();
    for (idx, col_name) in column_names.iter().enumerate() {
        let camel_key = snake_to_camel(col_name);
        let val_ref = row.get_ref(idx).map_err(|e| format!("Error getting column {}: {}", col_name, e))?;
        
        let json_val = match val_ref {
            rusqlite::types::ValueRef::Null => Value::Null,
            rusqlite::types::ValueRef::Integer(i) => {
                if col_name.starts_with("is_") || col_name.ends_with("_enabled") || col_name.ends_with("_installed") {
                    Value::Bool(i != 0)
                } else {
                    Value::Number(serde_json::Number::from(i))
                }
            }
            rusqlite::types::ValueRef::Real(f) => {
                serde_json::Number::from_f64(f)
                    .map(Value::Number)
                    .unwrap_or(Value::Null)
            }
            rusqlite::types::ValueRef::Text(t) => {
                let s = std::str::from_utf8(t).map_err(|e| format!("UTF-8 error in {}: {}", col_name, e))?;
                if col_name == "excluded_apps" || col_name == "excluded_domains" || col_name == "trend" || col_name == "top_apps" || col_name == "review" {
                    if let Ok(parsed) = serde_json::from_str::<Value>(s) {
                        parsed
                    } else {
                        Value::String(s.to_string())
                    }
                } else {
                    Value::String(s.to_string())
                }
            }
            rusqlite::types::ValueRef::Blob(b) => {
                Value::Array(b.iter().map(|&byte| Value::Number(serde_json::Number::from(byte))).collect())
            }
        };
        map.insert(camel_key, json_val);
    }
    // Synthesize 'id' for daily_domain_observations if not explicitly present as a column
    if !map.contains_key("id") && map.contains_key("cycleDate") && map.contains_key("browserFamily") && map.contains_key("domain") {
        if let (Some(cd), Some(bf), Some(d)) = (
            map.get("cycleDate").and_then(|v| v.as_str()),
            map.get("browserFamily").and_then(|v| v.as_str()),
            map.get("domain").and_then(|v| v.as_str()),
        ) {
            map.insert("id".to_string(), Value::String(format!("{}:{}:{}", cd, bf, d)));
        }
    }
    // Rehydrate exclusive classification for classification_rules
    if map.contains_key("matchPattern") && map.contains_key("classification") {
        if let Some(cat) = map.get("category").and_then(|v| v.as_str()) {
            if cat == "Study" {
                map.insert("classification".to_string(), Value::String("Study".to_string()));
                map.insert("isStudy".to_string(), Value::Bool(true));
            } else if cat == "Ambiguous" {
                map.insert("classification".to_string(), Value::String("Ambiguous".to_string()));
            }
        }
    }
    // Synthesize youtubeMetadata on activity_sessions when persisted YouTube IDs exist
    let vid = map.get("videoId").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(|s| s.to_string());
    let plid = map.get("playlistId").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(|s| s.to_string());
    let chid = map.get("channelId").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(|s| s.to_string());
    let canonical = map.get("canonicalChannelId").and_then(Value::as_str).map(str::to_owned);
    if vid.is_some() || plid.is_some() || chid.is_some() || canonical.is_some() {
        let mut yt = Map::new();
        if let Some(v) = vid { yt.insert("videoId".to_string(), Value::String(v)); }
        if let Some(p) = plid { yt.insert("playlistId".to_string(), Value::String(p)); }
        if let Some(handle) = chid.as_ref().filter(|c| c.starts_with('@')) {
            yt.insert("channelHandle".to_owned(), Value::String(handle.clone()));
        }
        if let Some(c) = canonical.or(chid) { yt.insert("channelId".to_string(), Value::String(c)); }
        map.insert("youtubeMetadata".to_string(), Value::Object(yt));
    }
    Ok(Value::Object(map))
}

pub fn get_table_column_names(conn: &Connection, table: &str) -> Result<Vec<String>, String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA table_info({})", table))
        .map_err(|e| format!("Failed to read schema for {}: {}", table, e))?;

    let rows = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|e| format!("Failed to fetch columns for {}: {}", table, e))?;

    let mut cols = Vec::new();
    for c in rows {
        cols.push(c.map_err(|e| e.to_string())?);
    }
    Ok(cols)
}

pub fn get_by_id(conn: &Connection, entity: &str, id: &str) -> Result<Option<Value>, String> {
    let table = validate_entity(entity)?;

    // Handle composite natural primary key for daily_domain_observations
    if table == "daily_domain_observations" {
        let parts: Vec<&str> = id.splitn(3, ':').collect();
        if parts.len() == 3 {
            let spec = QuerySpec {
                filter: Some({
                    let mut m = Map::new();
                    m.insert("cycleDate".to_string(), Value::String(parts[0].to_string()));
                    m.insert("browserFamily".to_string(), Value::String(parts[1].to_string()));
                    m.insert("domain".to_string(), Value::String(parts[2].to_string()));
                    m
                }),
                include_deleted: Some(true),
                order_by: None,
                limit: Some(1),
                offset: None,
            };
            let mut list = query_records(conn, entity, Some(spec))?;
            return Ok(list.pop());
        }
    }

    let columns = get_table_column_names(conn, table)?;
    let col_list = columns.join(", ");

    let query_sql = format!("SELECT {} FROM {} WHERE id = ?1 LIMIT 1", col_list, table);
    let mut stmt = conn.prepare(&query_sql).map_err(|e| e.to_string())?;

    let mut rows = stmt.query(params![id]).map_err(|e| e.to_string())?;
    if let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let json = row_to_json(row, &columns)?;
        Ok(Some(json))
    } else {
        Ok(None)
    }
}

pub fn query_records(conn: &Connection, entity: &str, spec: Option<QuerySpec>) -> Result<Vec<Value>, String> {
    let table = validate_entity(entity)?;
    let columns = get_table_column_names(conn, table)?;
    let col_list = columns.join(", ");

    let mut where_clauses: Vec<String> = Vec::new();
    let mut sql_params: Vec<Box<dyn ToSql>> = Vec::new();

    let has_deleted_at = columns.iter().any(|c| c == "deleted_at");

    if let Some(ref s) = spec {
        let include_deleted = s.include_deleted.unwrap_or(false);
        if has_deleted_at && !include_deleted {
            where_clauses.push("(deleted_at IS NULL OR deleted_at = 'NULL')".to_string());
        }

        if let Some(ref filter_map) = s.filter {
            for (key, val) in filter_map {
                let snake_col = camel_to_snake(key);
                if !columns.iter().any(|c| c == &snake_col) {
                    continue;
                }

                if val.is_object() {
                    let obj = val.as_object().unwrap();
                    for (op, op_val) in obj {
                        match op.as_str() {
                            "eq" => {
                                sql_params.push(Box::new(json_val_to_sql(op_val)?));
                                where_clauses.push(format!("{} = ?{}", snake_col, sql_params.len()));
                            }
                            "neq" => {
                                sql_params.push(Box::new(json_val_to_sql(op_val)?));
                                where_clauses.push(format!("{} != ?{}", snake_col, sql_params.len()));
                            }
                            "gt" => {
                                sql_params.push(Box::new(json_val_to_sql(op_val)?));
                                where_clauses.push(format!("{} > ?{}", snake_col, sql_params.len()));
                            }
                            "gte" => {
                                sql_params.push(Box::new(json_val_to_sql(op_val)?));
                                where_clauses.push(format!("{} >= ?{}", snake_col, sql_params.len()));
                            }
                            "lt" => {
                                sql_params.push(Box::new(json_val_to_sql(op_val)?));
                                where_clauses.push(format!("{} < ?{}", snake_col, sql_params.len()));
                            }
                            "lte" => {
                                sql_params.push(Box::new(json_val_to_sql(op_val)?));
                                where_clauses.push(format!("{} <= ?{}", snake_col, sql_params.len()));
                            }
                            "isNull" => {
                                if op_val.as_bool().unwrap_or(false) {
                                    where_clauses.push(format!("{} IS NULL", snake_col));
                                } else {
                                    where_clauses.push(format!("{} IS NOT NULL", snake_col));
                                }
                            }
                            "in" => {
                                if let Some(arr) = op_val.as_array() {
                                    if !arr.is_empty() {
                                        let mut placeholders = Vec::new();
                                        for item in arr {
                                            sql_params.push(Box::new(json_val_to_sql(item)?));
                                            placeholders.push(format!("?{}", sql_params.len()));
                                        }
                                        where_clauses.push(format!("{} IN ({})", snake_col, placeholders.join(", ")));
                                    }
                                }
                            }
                            _ => {}
                        }
                    }
                } else if val.is_null() {
                    where_clauses.push(format!("{} IS NULL", snake_col));
                } else {
                    sql_params.push(Box::new(json_val_to_sql(val)?));
                    where_clauses.push(format!("{} = ?{}", snake_col, sql_params.len()));
                }
            }
        }
    } else if has_deleted_at {
        where_clauses.push("(deleted_at IS NULL OR deleted_at = 'NULL')".to_string());
    }

    let mut sql = format!("SELECT {} FROM {}", col_list, table);
    if !where_clauses.is_empty() {
        sql.push_str(" WHERE ");
        sql.push_str(&where_clauses.join(" AND "));
    }

    if let Some(ref s) = spec {
        if let Some(ref order) = s.order_by {
            let col = camel_to_snake(&order.field);
            if columns.iter().any(|c| c == &col) {
                let dir = if order.direction.eq_ignore_ascii_case("desc") { "DESC" } else { "ASC" };
                sql.push_str(&format!(" ORDER BY {} {}", col, dir));
            }
        }

        if let Some(limit) = s.limit {
            sql.push_str(&format!(" LIMIT {}", limit));
            if let Some(offset) = s.offset {
                sql.push_str(&format!(" OFFSET {}", offset));
            }
        }
    }

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let param_refs: Vec<&dyn ToSql> = sql_params.iter().map(|b| b.as_ref()).collect();

    let rows = stmt
        .query_map(params_from_iter(param_refs), |row| {
            row_to_json(row, &columns).map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(std::io::Error::new(std::io::ErrorKind::Other, e))))
        })
        .map_err(|e| e.to_string())?;

    let mut results = Vec::new();
    for r in rows {
        results.push(r.map_err(|e| e.to_string())?);
    }
    Ok(results)
}

fn json_val_to_sql(val: &Value) -> Result<rusqlite::types::Value, String> {
    match val {
        Value::Null => Ok(rusqlite::types::Value::Null),
        Value::Bool(b) => Ok(rusqlite::types::Value::Integer(if *b { 1 } else { 0 })),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                Ok(rusqlite::types::Value::Integer(i))
            } else if let Some(f) = n.as_f64() {
                Ok(rusqlite::types::Value::Real(f))
            } else {
                Ok(rusqlite::types::Value::Text(n.to_string()))
            }
        }
        Value::String(s) => Ok(rusqlite::types::Value::Text(s.clone())),
        Value::Array(_) | Value::Object(_) => Ok(rusqlite::types::Value::Text(val.to_string())),
    }
}

fn normalize_classification_rule_write(
    conn: &Connection,
    existing_id: Option<&str>,
    mapped_obj: &mut Map<String, Value>,
) {
    let cls = match mapped_obj.get("classification").and_then(|v| v.as_str()) {
        Some(s) => s.to_string(),
        None => return,
    };
    if cls == "Study" {
        mapped_obj.insert("classification".to_string(), Value::String("Productive".to_string()));
        if !mapped_obj.contains_key("category")
            || mapped_obj.get("category").and_then(|v| v.as_str()) == Some("Other")
        {
            mapped_obj.insert("category".to_string(), Value::String("Study".to_string()));
        }
    } else if cls == "Ambiguous" {
        mapped_obj.insert("classification".to_string(), Value::String("Neutral".to_string()));
        mapped_obj.insert("category".to_string(), Value::String("Ambiguous".to_string()));
    } else if matches!(cls.as_str(), "Productive" | "Unproductive" | "Neutral" | "Undefined") {
        let is_study_flag = mapped_obj.get("isStudy").and_then(|v| v.as_bool());
        let explicit_cat = mapped_obj.get("category").and_then(|v| v.as_str());
        if cls == "Productive" && (is_study_flag == Some(true) || (explicit_cat == Some("Study") && is_study_flag != Some(false))) {
            mapped_obj.insert("classification".to_string(), Value::String("Productive".to_string()));
            mapped_obj.insert("category".to_string(), Value::String("Study".to_string()));
        } else if explicit_cat == Some("Study") || explicit_cat == Some("Ambiguous") {
            mapped_obj.insert("category".to_string(), Value::String("Other".to_string()));
        } else if !mapped_obj.contains_key("category") {
            let existing_cat = existing_id.and_then(|id| {
                conn.query_row(
                    "SELECT category FROM classification_rules WHERE id = ?1",
                    params![id],
                    |r| r.get::<_, String>(0),
                )
                .ok()
            });
            if matches!(existing_cat.as_deref(), Some("Study") | Some("Ambiguous")) {
                mapped_obj.insert("category".to_string(), Value::String("Other".to_string()));
            }
        }
    }
}

pub fn insert_record(conn: &Connection, entity: &str, record: Value) -> Result<Value, String> {
    let table = validate_entity(entity)?;
    if table == "daily_domain_observations" {
        return Err("Direct entity insert into 'daily_domain_observations' is strictly forbidden. Domain observations must be recorded through authorized tracking pipelines.".to_string());
    }
    let columns = get_table_column_names(conn, table)?;
    let obj = record.as_object().ok_or_else(|| "Record must be a JSON object".to_string())?;

    let mut mapped_obj = obj.clone();
    if table == "classification_rules" {
        normalize_classification_rule_write(conn, None, &mut mapped_obj);
        let is_deleted = mapped_obj.get("deletedAt").map(|v| !v.is_null()).unwrap_or(false);
        let tt = mapped_obj.get("targetType").and_then(|v| v.as_str()).unwrap_or("");
        let mp = mapped_obj.get("matchPattern").and_then(|v| v.as_str()).unwrap_or("");
        if !is_deleted && tt == "url_pattern" && mp.starts_with("youtube:") {
            let dup_exists: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM classification_rules WHERE target_type = 'url_pattern' AND match_pattern = ?1 AND deleted_at IS NULL)",
                    params![mp],
                    |r| r.get(0),
                )
                .unwrap_or(false);
            if dup_exists {
                return Err(format!("Duplicate canonical YouTube rule already exists for '{}'", mp));
            }
        }
    }
    if table == "study_sessions" {
        crate::db::study_lifecycle::validate_study_insert_with_now(conn, &mut mapped_obj, chrono::Utc::now())?;
    }

    let mut cols: Vec<String> = Vec::new();
    let mut placeholders: Vec<String> = Vec::new();
    let mut values: Vec<Box<dyn ToSql>> = Vec::new();

    for (k, v) in &mapped_obj {
        let snake = camel_to_snake(k);
        if columns.iter().any(|c| c == &snake) {
            cols.push(snake);
            values.push(Box::new(json_val_to_sql(v)?));
            placeholders.push(format!("?{}", values.len()));
        }
    }

    if cols.is_empty() {
        return Err("No valid columns provided for insert".to_string());
    }

    let sql = format!(
        "INSERT INTO {} ({}) VALUES ({})",
        table,
        cols.join(", "),
        placeholders.join(", ")
    );

    let param_refs: Vec<&dyn ToSql> = values.iter().map(|b| b.as_ref()).collect();
    conn.execute(&sql, params_from_iter(param_refs))
        .map_err(|e| format!("Insert failed into {}: {}", table, e))?;

    if let Some(id_val) = obj.get("id").and_then(|v| v.as_str()) {
        get_by_id(conn, table, id_val)?
            .ok_or_else(|| "Failed to reload inserted record".to_string())
    } else {
        Ok(record)
    }
}

pub fn update_record(conn: &Connection, entity: &str, id: &str, patch: Value) -> Result<Value, String> {
    let table = validate_entity(entity)?;
    if table == "daily_domain_observations" {
        return Err("Direct entity update of 'daily_domain_observations' is strictly forbidden. Domain observations must be recorded through authorized tracking pipelines.".to_string());
    }
    let columns = get_table_column_names(conn, table)?;
    let obj = patch.as_object().ok_or_else(|| "Patch must be a JSON object".to_string())?;

    let mut mapped_obj = obj.clone();
    if table == "classification_rules" {
        normalize_classification_rule_write(conn, Some(id), &mut mapped_obj);
    }
    if table == "study_sessions" {
        crate::db::study_lifecycle::validate_study_update_with_now(conn, id, &mut mapped_obj, chrono::Utc::now())?;
    }

    let mut set_clauses: Vec<String> = Vec::new();
    let mut values: Vec<Box<dyn ToSql>> = Vec::new();

    for (k, v) in &mapped_obj {
        let snake = camel_to_snake(k);
        if snake != "id" && columns.iter().any(|c| c == &snake) {
            values.push(Box::new(json_val_to_sql(v)?));
            set_clauses.push(format!("{} = ?{}", snake, values.len()));
        }
    }

    if set_clauses.is_empty() {
        return get_by_id(conn, table, id)?
            .ok_or_else(|| format!("Record {} not found in {}", id, table));
    }

    values.push(Box::new(id.to_string()));
    let sql = format!(
        "UPDATE {} SET {} WHERE id = ?{}",
        table,
        set_clauses.join(", "),
        values.len()
    );

    let param_refs: Vec<&dyn ToSql> = values.iter().map(|b| b.as_ref()).collect();
    let affected = conn.execute(&sql, params_from_iter(param_refs))
        .map_err(|e| format!("Update failed on {}: {}", table, e))?;

    if affected == 0 {
        return Err(format!("Record with id '{}' not found in '{}'", id, table));
    }

    get_by_id(conn, table, id)?
        .ok_or_else(|| "Failed to reload updated record".to_string())
}

pub fn soft_delete(conn: &Connection, entity: &str, id: &str) -> Result<(), String> {
    let table = validate_entity(entity)?;
    if table == "daily_domain_observations" {
        return Err("Direct entity deletion of 'daily_domain_observations' via generic soft_delete is not supported. Use dedicated domain observation deletion APIs.".to_string());
    }
    if table == "study_sessions" {
        crate::db::study_lifecycle::validate_study_soft_delete_with_now(conn, id, chrono::Utc::now())?;
    }
    let columns = get_table_column_names(conn, table)?;
    if !columns.iter().any(|c| c == "deleted_at") {
        return Err(format!("Entity '{}' does not support soft-deletion (missing deleted_at)", table));
    }

    let now_ts = get_utc_now(conn);
    let sql = format!(
        "UPDATE {} SET deleted_at = ?2, sync_status = 'pending_sync', updated_at = ?2 WHERE id = ?1",
        table
    );
    let affected = conn.execute(&sql, params![id, now_ts])
        .map_err(|e| format!("Soft delete failed on {}: {}", table, e))?;

    if affected == 0 {
        return Err(format!("Record with id '{}' not found in '{}'", id, table));
    }
    Ok(())
}

pub fn restore_record(conn: &Connection, entity: &str, id: &str) -> Result<(), String> {
    let table = validate_entity(entity)?;
    if table == "daily_domain_observations" {
        return Err("Direct entity restoration of 'daily_domain_observations' via generic restore is not supported.".to_string());
    }
    if table == "study_sessions" {
        crate::db::study_lifecycle::validate_study_restore_with_now(conn, id, chrono::Utc::now())?;
    }
    let columns = get_table_column_names(conn, table)?;
    if !columns.iter().any(|c| c == "deleted_at") {
        return Err(format!("Entity '{}' does not support restoration", table));
    }

    let sql = format!(
        "UPDATE {} SET deleted_at = NULL, sync_status = 'pending_sync', updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?1",
        table
    );
    let affected = conn.execute(&sql, params![id])
        .map_err(|e| format!("Restore failed on {}: {}", table, e))?;

    if affected == 0 {
        return Err(format!("Record with id '{}' not found in '{}'", id, table));
    }
    Ok(())
}

pub fn get_pending_sync(conn: &Connection, entity: &str) -> Result<Vec<Value>, String> {
    let table = validate_entity(entity)?;
    // Decision 1: daily_domain_observations is strictly local-only (no cloud sync)
    if table == "daily_domain_observations" {
        return Ok(Vec::new());
    }
    let spec = QuerySpec {
        filter: Some(Map::from_iter([(
            "syncStatus".to_string(),
            Value::String("pending_sync".to_string()),
        )])),
        include_deleted: Some(true),
        order_by: None,
        limit: None,
        offset: None,
    };
    query_records(conn, entity, Some(spec))
}

pub fn acknowledge_sync(conn: &Connection, entity: &str, ids: &[String], synced_at: &str) -> Result<(), String> {
    let table = validate_entity(entity)?;
    if ids.is_empty() {
        return Ok(());
    }

    let mut placeholders = Vec::new();
    let mut values: Vec<Box<dyn ToSql>> = Vec::new();
    values.push(Box::new(synced_at.to_string()));

    for id in ids {
        values.push(Box::new(id.clone()));
        placeholders.push(format!("?{}", values.len()));
    }

    let sql = format!(
        "UPDATE {} SET sync_status = 'synced', updated_at = ?1 WHERE id IN ({})",
        table,
        placeholders.join(", ")
    );

    let param_refs: Vec<&dyn ToSql> = values.iter().map(|b| b.as_ref()).collect();
    conn.execute(&sql, params_from_iter(param_refs))
        .map_err(|e| format!("Acknowledge sync failed on {}: {}", table, e))?;
    Ok(())
}

pub fn purge_acknowledged_tombstones(conn: &Connection, entity: &str, older_than_timestamp: &str) -> Result<u64, String> {
    let table = validate_entity(entity)?;
    let columns = get_table_column_names(conn, table)?;
    if !columns.iter().any(|c| c == "deleted_at") {
        return Ok(0);
    }

    // Standard Invariant: Tombstones must NEVER be purged before sync acknowledgment!
    let sql = format!(
        "DELETE FROM {} WHERE deleted_at IS NOT NULL AND sync_status = 'synced' AND deleted_at < ?1",
        table
    );
    let affected = conn.execute(&sql, params![older_than_timestamp])
        .map_err(|e| format!("Purge acknowledged tombstones failed on {}: {}", table, e))?;

    Ok(affected as u64)
}

pub fn apply_settings_patch(
    conn: &Connection,
    patch: Value,
    watermarks: Option<Vec<FieldTimestampWatermark>>,
) -> Result<Value, String> {
    let current_settings = query_records(conn, "tracking_settings", None)?
        .into_iter()
        .next();

    let patch_obj = patch.as_object().ok_or_else(|| "Patch must be a JSON object".to_string())?;

    if let Some(existing) = current_settings {
        let existing_obj = existing.as_object().unwrap();
        let existing_id = existing_obj.get("id").and_then(|v| v.as_str()).unwrap_or("default");

        let mut filtered_patch = Map::new();
        for (field, val) in patch_obj {
            let mut can_apply = true;
            if let Some(ref wms) = watermarks {
                if let Some(wm) = wms.iter().find(|w| w.field_name == *field) {
                    if let Some(existing_updated) = existing_obj.get("updatedAt").and_then(|v| v.as_str()) {
                        if wm.updated_at.as_str() < existing_updated {
                            can_apply = false;
                        }
                    }
                }
            }
            if can_apply {
                filtered_patch.insert(field.clone(), val.clone());
            }
        }

        filtered_patch.insert("updatedAt".to_string(), Value::String(get_utc_now(conn)));
        update_record(conn, "tracking_settings", existing_id, Value::Object(filtered_patch))
    } else {
        let mut new_record = patch_obj.clone();
        if !new_record.contains_key("id") {
            new_record.insert("id".to_string(), Value::String("settings-default".to_string()));
        }
        if !new_record.contains_key("userId") {
            new_record.insert("userId".to_string(), Value::String("default_user".to_string()));
        }
        if !new_record.contains_key("deviceId") {
            new_record.insert("deviceId".to_string(), Value::String("default_device".to_string()));
        }
        let now = get_utc_now(conn);
        new_record.insert("createdAt".to_string(), Value::String(now.clone()));
        new_record.insert("updatedAt".to_string(), Value::String(now));
        insert_record(conn, "tracking_settings", Value::Object(new_record))
    }
}

pub fn execute_transaction(conn: &mut Connection, operations: Vec<TransactionOp>) -> Result<(), String> {
    let tx = conn.transaction().map_err(|e| format!("Failed to begin transaction: {}", e))?;
    for op in operations {
        match op {
            TransactionOp::Insert { entity, record } => {
                insert_record_tx(&tx, &entity, record)?;
            }
            TransactionOp::Update { entity, id, patch } => {
                update_record_tx(&tx, &entity, &id, patch)?;
            }
            TransactionOp::SoftDelete { entity, id } => {
                soft_delete_tx(&tx, &entity, &id)?;
            }
            TransactionOp::Restore { entity, id } => {
                restore_record_tx(&tx, &entity, &id)?;
            }
        }
    }
    tx.commit().map_err(|e| format!("Failed to commit transaction: {}", e))?;
    Ok(())
}

fn insert_record_tx(tx: &Transaction, entity: &str, record: Value) -> Result<(), String> {
    let table = validate_entity(entity)?;
    if table == "daily_domain_observations" {
        return Err("Direct entity insert into 'daily_domain_observations' is strictly forbidden. Domain observations must be recorded through authorized tracking pipelines.".to_string());
    }
    let columns = get_table_column_names(tx, table)?;
    let obj = record.as_object().ok_or_else(|| "Record must be a JSON object".to_string())?;

    let mut mapped_obj = obj.clone();
    if table == "classification_rules" {
        normalize_classification_rule_write(tx, None, &mut mapped_obj);
    }

    let mut cols: Vec<String> = Vec::new();
    let mut placeholders: Vec<String> = Vec::new();
    let mut values: Vec<Box<dyn ToSql>> = Vec::new();

    for (k, v) in &mapped_obj {
        let snake = camel_to_snake(k);
        if columns.iter().any(|c| c == &snake) {
            cols.push(snake);
            values.push(Box::new(json_val_to_sql(v)?));
            placeholders.push(format!("?{}", values.len()));
        }
    }

    let sql = format!(
        "INSERT INTO {} ({}) VALUES ({})",
        table,
        cols.join(", "),
        placeholders.join(", ")
    );

    let param_refs: Vec<&dyn ToSql> = values.iter().map(|b| b.as_ref()).collect();
    tx.execute(&sql, params_from_iter(param_refs))
        .map_err(|e| format!("Insert failed into {}: {}", table, e))?;
    Ok(())
}

fn update_record_tx(tx: &Transaction, entity: &str, id: &str, patch: Value) -> Result<(), String> {
    let table = validate_entity(entity)?;
    if table == "daily_domain_observations" {
        return Err("Direct entity update of 'daily_domain_observations' is strictly forbidden. Domain observations must be recorded through authorized tracking pipelines.".to_string());
    }
    let columns = get_table_column_names(tx, table)?;
    let obj = patch.as_object().ok_or_else(|| "Patch must be a JSON object".to_string())?;

    let mut mapped_obj = obj.clone();
    if table == "classification_rules" {
        normalize_classification_rule_write(tx, Some(id), &mut mapped_obj);
    }

    let mut set_clauses: Vec<String> = Vec::new();
    let mut values: Vec<Box<dyn ToSql>> = Vec::new();

    for (k, v) in &mapped_obj {
        let snake = camel_to_snake(k);
        if snake != "id" && columns.iter().any(|c| c == &snake) {
            values.push(Box::new(json_val_to_sql(v)?));
            set_clauses.push(format!("{} = ?{}", snake, values.len()));
        }
    }

    if set_clauses.is_empty() {
        return Ok(());
    }

    values.push(Box::new(id.to_string()));
    let sql = format!(
        "UPDATE {} SET {} WHERE id = ?{}",
        table,
        set_clauses.join(", "),
        values.len()
    );

    let param_refs: Vec<&dyn ToSql> = values.iter().map(|b| b.as_ref()).collect();
    tx.execute(&sql, params_from_iter(param_refs))
        .map_err(|e| format!("Update failed on {}: {}", table, e))?;
    Ok(())
}

fn soft_delete_tx(tx: &Transaction, entity: &str, id: &str) -> Result<(), String> {
    let table = validate_entity(entity)?;
    if table == "daily_domain_observations" {
        return Err("Direct entity deletion of 'daily_domain_observations' via generic soft_delete is not supported. Use dedicated domain observation deletion APIs.".to_string());
    }
    let sql = format!(
        "UPDATE {} SET deleted_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), sync_status = 'pending_sync', updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?1",
        table
    );
    tx.execute(&sql, params![id])
        .map_err(|e| format!("Soft delete failed on {}: {}", table, e))?;
    Ok(())
}

fn restore_record_tx(tx: &Transaction, entity: &str, id: &str) -> Result<(), String> {
    let table = validate_entity(entity)?;
    if table == "daily_domain_observations" {
        return Err("Direct entity restoration of 'daily_domain_observations' via generic restore is not supported.".to_string());
    }
    let sql = format!(
        "UPDATE {} SET deleted_at = NULL, sync_status = 'pending_sync', updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?1",
        table
    );
    tx.execute(&sql, params![id])
        .map_err(|e| format!("Restore failed on {}: {}", table, e))?;
    Ok(())
}

// ----------------- DOMAIN OBSERVATION FUNCTIONS (Phase 2 DB-01) -----------------

pub fn validate_cycle_date(cycle_date: &str) -> Result<(), String> {
    if cycle_date.len() != 10 {
        return Err(format!("Invalid cycle_date '{}': length must be exactly 10 characters (YYYY-MM-DD)", cycle_date));
    }
    let parts: Vec<&str> = cycle_date.split('-').collect();
    if parts.len() != 3 {
        return Err(format!("Invalid cycle_date '{}': must be formatted as YYYY-MM-DD", cycle_date));
    }
    let year: u32 = parts[0].parse().map_err(|_| format!("Invalid year in cycle_date '{}'", cycle_date))?;
    let month: u32 = parts[1].parse().map_err(|_| format!("Invalid month in cycle_date '{}'", cycle_date))?;
    let day: u32 = parts[2].parse().map_err(|_| format!("Invalid day in cycle_date '{}'", cycle_date))?;
    if year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31 {
        return Err(format!("Out of range cycle_date '{}'", cycle_date));
    }
    Ok(())
}

pub fn validate_browser_family(browser_family: &str) -> Result<&'static str, String> {
    match browser_family.to_lowercase().as_str() {
        "chrome" => Ok("chrome"),
        "firefox" => Ok("firefox"),
        "edge" => Ok("edge"),
        "brave" => Ok("brave"),
        "opera" => Ok("opera"),
        "vivaldi" => Ok("vivaldi"),
        _ => Err(format!(
            "Invalid browser_family '{}': must be one of 'chrome', 'firefox', 'edge', 'brave', 'opera', 'vivaldi'",
            browser_family
        )),
    }
}

pub fn validate_normalized_domain(domain: &str) -> Result<String, String> {
    let d = domain.trim().to_lowercase();
    if d.is_empty() {
        return Err("Domain cannot be empty".to_string());
    }
    if d.len() > 253 {
        return Err(format!("Domain '{}' exceeds maximum length of 253 characters", d));
    }
    if d.contains("://") || d.contains('/') || d.contains('\\') || d.contains('?') || d.contains('#') || d.contains(':') || d.contains('@') {
        return Err(format!(
            "Domain '{}' is not a normalized domain name: contains forbidden URL components (scheme, path, query, hash, port, or auth)",
            domain
        ));
    }
    if d.contains(char::is_whitespace) {
        return Err(format!("Domain '{}' contains whitespace", domain));
    }
    if d.starts_with('.') || d.ends_with('.') || d.starts_with('-') || d.ends_with('-') {
        return Err(format!("Domain '{}' cannot start or end with a dot or hyphen", domain));
    }
    if !d.contains('.') {
        return Err(format!("Domain '{}' is not a valid eTLD+1 registrable domain: missing dot", domain));
    }
    if d == "localhost" || d.ends_with(".localhost") || d.ends_with(".local") || d.ends_with(".internal") || d.ends_with(".lan") {
        return Err(format!("Domain '{}' is a local or internal host, not allowed", domain));
    }
    let is_ipv4 = d.split('.').all(|p| p.parse::<u8>().is_ok()) && d.split('.').count() == 4;
    if is_ipv4 {
        return Err(format!("Domain '{}' is an IP address, not an eTLD+1 domain", domain));
    }
    for label in d.split('.') {
        if label.is_empty() || label.len() > 63 {
            return Err(format!("Domain '{}' has invalid label length", domain));
        }
        if label.starts_with('-') || label.ends_with('-') {
            return Err(format!("Domain label '{}' cannot start or end with hyphen", label));
        }
        if !label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return Err(format!("Domain label '{}' contains invalid characters", label));
        }
    }
    Ok(d)
}

pub fn upsert_daily_domain_observation(
    conn: &Connection,
    cycle_date: &str,
    browser_family: &str,
    domain: &str,
    now: Option<&str>,
) -> Result<Value, String> {
    validate_cycle_date(cycle_date)?;
    let bf = validate_browser_family(browser_family)?;
    let d = validate_normalized_domain(domain)?;

    let current_now = match now {
        Some(n) => n.to_string(),
        None => get_utc_now(conn),
    };

    let sql = r#"
        INSERT INTO daily_domain_observations (cycle_date, browser_family, domain, created_at, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?4)
        ON CONFLICT(cycle_date, browser_family, domain)
        DO UPDATE SET updated_at = excluded.updated_at
    "#;

    conn.execute(sql, params![cycle_date, bf, d, current_now])
        .map_err(|e| format!("Upsert failed for domain observation: {}", e))?;

    let mut stmt = conn
        .prepare("SELECT cycle_date, browser_family, domain, created_at, updated_at FROM daily_domain_observations WHERE cycle_date = ?1 AND browser_family = ?2 AND domain = ?3")
        .map_err(|e| e.to_string())?;

    let res = stmt.query_row(params![cycle_date, bf, d], |row| {
        let cd: String = row.get(0)?;
        let fam: String = row.get(1)?;
        let dom: String = row.get(2)?;
        let ca: String = row.get(3)?;
        let ua: String = row.get(4)?;
        Ok(json!({
            "id": format!("{}:{}:{}", cd, fam, dom),
            "cycleDate": cd,
            "browserFamily": fam,
            "domain": dom,
            "createdAt": ca,
            "updatedAt": ua
        }))
    }).map_err(|e| e.to_string())?;

    Ok(res)
}

pub fn get_daily_domain_observations(
    conn: &Connection,
    cycle_date: &str,
    browser_family: Option<&str>,
) -> Result<Vec<Value>, String> {
    validate_cycle_date(cycle_date)?;

    let mut results = Vec::new();

    if let Some(bf) = browser_family {
        let valid_bf = validate_browser_family(bf)?;
        let mut stmt = conn
            .prepare("SELECT cycle_date, browser_family, domain, created_at, updated_at FROM daily_domain_observations WHERE cycle_date = ?1 AND browser_family = ?2 ORDER BY domain ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt.query_map(params![cycle_date, valid_bf], |row| {
            let cd: String = row.get(0)?;
            let fam: String = row.get(1)?;
            let dom: String = row.get(2)?;
            let ca: String = row.get(3)?;
            let ua: String = row.get(4)?;
            Ok(json!({
                "id": format!("{}:{}:{}", cd, fam, dom),
                "cycleDate": cd,
                "browserFamily": fam,
                "domain": dom,
                "createdAt": ca,
                "updatedAt": ua
            }))
        }).map_err(|e| e.to_string())?;
        for r in rows {
            results.push(r.map_err(|e| e.to_string())?);
        }
    } else {
        let mut stmt = conn
            .prepare("SELECT cycle_date, browser_family, domain, created_at, updated_at FROM daily_domain_observations WHERE cycle_date = ?1 ORDER BY browser_family ASC, domain ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt.query_map(params![cycle_date], |row| {
            let cd: String = row.get(0)?;
            let fam: String = row.get(1)?;
            let dom: String = row.get(2)?;
            let ca: String = row.get(3)?;
            let ua: String = row.get(4)?;
            Ok(json!({
                "id": format!("{}:{}:{}", cd, fam, dom),
                "cycleDate": cd,
                "browserFamily": fam,
                "domain": dom,
                "createdAt": ca,
                "updatedAt": ua
            }))
        }).map_err(|e| e.to_string())?;
        for r in rows {
            results.push(r.map_err(|e| e.to_string())?);
        }
    }

    Ok(results)
}

pub fn prune_daily_domain_observations(
    conn: &Connection,
    cutoff_cycle_date: &str,
) -> Result<u64, String> {
    validate_cycle_date(cutoff_cycle_date)?;
    let _ = conn.execute(
        "DELETE FROM website_duration_checkpoints WHERE cycle_date < ?1",
        params![cutoff_cycle_date],
    );
    let count = conn
        .execute(
            "DELETE FROM daily_domain_observations WHERE cycle_date < ?1",
            params![cutoff_cycle_date],
        )
        .map_err(|e| format!("Pruning daily domain observations failed: {}", e))?;
    Ok(count as u64)
}

pub fn delete_daily_domain_observations(
    conn: &Connection,
    cycle_date: Option<&str>,
) -> Result<u64, String> {
    let count = match cycle_date {
        Some(cd) => {
            validate_cycle_date(cd)?;
            conn.execute(
                "DELETE FROM daily_domain_observations WHERE cycle_date = ?1",
                params![cd],
            )
            .map_err(|e| format!("Delete daily domain observations for cycle date failed: {}", e))?
        }
        None => {
            conn.execute("DELETE FROM daily_domain_observations", [])
                .map_err(|e| format!("Delete all daily domain observations failed: {}", e))?
        }
    };
    Ok(count as u64)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WalCheckpointResult {
    pub busy: bool,
    pub log_frames: i64,
    pub checkpointed_frames: i64,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PurgeSummary {
    pub activity_sessions_deleted: usize,
    pub daily_app_aggregates_deleted: usize,
    pub daily_domain_aggregates_deleted: usize,
    pub daily_idle_aggregates_deleted: usize,
    pub idle_sessions_deleted: usize,
    pub manual_activity_entries_deleted: usize,
    pub study_sessions_deleted: usize,
    pub study_resources_deleted: usize,
    pub study_goals_deleted: usize,
    pub goal_achievement_events_deleted: usize,
    pub saved_reports_deleted: usize,
    pub classification_rules_deleted: usize,
    pub active_cycle_deltas_deleted: usize,
    pub daily_domain_observations_deleted: usize,
    pub sync_queue_deleted: usize,
    pub sync_conflicts_deleted: usize,
    pub sync_watermarks_deleted: usize,
    pub cycle_configurations_deleted: usize,
    pub browser_installations_deleted: usize,
    pub devices_deleted: usize,
    pub total_records_deleted: usize,
    #[serde(default)]
    pub wal_checkpoint: Option<WalCheckpointResult>,
    #[serde(default)]
    pub vacuum_completed: bool,
}

/// Queries and validates the outcome of PRAGMA wal_checkpoint(TRUNCATE).
/// SQLite documents that column 0 returns 1 if checkpointing was blocked by
/// concurrent readers/writers, or 0 if completed.
/// Columns 1 and 2 report total log frames and checkpointed frames.
pub fn execute_wal_checkpoint_truncate(conn: &Connection) -> Result<WalCheckpointResult, rusqlite::Error> {
    let mut stmt = conn.prepare("PRAGMA wal_checkpoint(TRUNCATE);")?;
    let (busy_int, log_frames, checkpointed_frames) = stmt.query_row([], |row| {
        let b: i64 = row.get(0)?;
        let l: i64 = row.get(1)?;
        let c: i64 = row.get(2)?;
        Ok((b, l, c))
    })?;

    let busy = busy_int != 0;
    let truncated = !busy && log_frames >= 0 && checkpointed_frames >= 0;

    Ok(WalCheckpointResult {
        busy,
        log_frames,
        checkpointed_frames,
        truncated,
    })
}

/// Atomically purges all user-generated activity, study, linkable hardware/device records,
/// browser pairing records, and sync tracking records from SQLite.
/// System schema and migration tracking (_schema_migrations) are strictly preserved.
pub fn purge_all_user_data(conn: &mut Connection) -> Result<PurgeSummary, String> {
    let tx = conn
        .transaction()
        .map_err(|e| format!("Failed to begin user data purge transaction: {}", e))?;

    // Foreign key safety: delete child tables before parent tables
    let study_sessions_deleted = tx
        .execute("DELETE FROM study_sessions", [])
        .map_err(|e| format!("Failed to purge study_sessions: {}", e))?;

    let _ = tx.execute("DELETE FROM study_timer_state", []);

    let study_resources_deleted = tx
        .execute("DELETE FROM study_resources", [])
        .map_err(|e| format!("Failed to purge study_resources: {}", e))?;

    let study_goals_deleted = tx
        .execute("DELETE FROM study_goals", [])
        .map_err(|e| format!("Failed to purge study_goals: {}", e))?;

    let goal_achievement_events_deleted = tx
        .execute("DELETE FROM goal_achievement_events", [])
        .map_err(|e| format!("Failed to purge goal_achievement_events: {}", e))?;

    let _ = tx.execute("DELETE FROM notification_events", []);

    let activity_sessions_deleted = tx
        .execute("DELETE FROM activity_sessions", [])
        .map_err(|e| format!("Failed to purge activity_sessions: {}", e))?;

    let daily_app_aggregates_deleted = tx
        .execute("DELETE FROM daily_app_aggregates", [])
        .map_err(|e| format!("Failed to purge daily_app_aggregates: {}", e))?;

    let daily_domain_aggregates_deleted = tx
        .execute("DELETE FROM daily_domain_aggregates", [])
        .map_err(|e| format!("Failed to purge daily_domain_aggregates: {}", e))?;

    let daily_idle_aggregates_deleted = tx
        .execute("DELETE FROM daily_idle_aggregates", [])
        .map_err(|e| format!("Failed to purge daily_idle_aggregates: {}", e))?;

    let idle_sessions_deleted = tx
        .execute("DELETE FROM idle_sessions", [])
        .map_err(|e| format!("Failed to purge idle_sessions: {}", e))?;

    let manual_activity_entries_deleted = tx
        .execute("DELETE FROM manual_activity_entries", [])
        .map_err(|e| format!("Failed to purge manual_activity_entries: {}", e))?;

    let active_cycle_deltas_deleted = tx
        .execute("DELETE FROM active_cycle_deltas", [])
        .map_err(|e| format!("Failed to purge active_cycle_deltas: {}", e))?;

    let daily_domain_observations_deleted = tx
        .execute("DELETE FROM daily_domain_observations", [])
        .map_err(|e| format!("Failed to purge daily_domain_observations: {}", e))?;

    let saved_reports_deleted = tx
        .execute("DELETE FROM saved_reports", [])
        .map_err(|e| format!("Failed to purge saved_reports: {}", e))?;

    let classification_rules_deleted = tx
        .execute("DELETE FROM classification_rules", [])
        .map_err(|e| format!("Failed to purge classification_rules: {}", e))?;

    let sync_queue_deleted = tx
        .execute("DELETE FROM sync_queue", [])
        .map_err(|e| format!("Failed to purge sync_queue: {}", e))?;

    let sync_conflicts_deleted = tx
        .execute("DELETE FROM sync_conflicts", [])
        .map_err(|e| format!("Failed to purge sync_conflicts: {}", e))?;

    let sync_watermarks_deleted = tx
        .execute("DELETE FROM sync_watermarks", [])
        .map_err(|e| format!("Failed to purge sync_watermarks: {}", e))?;

    let cycle_configurations_deleted = tx
        .execute("DELETE FROM cycle_configurations", [])
        .map_err(|e| format!("Failed to purge cycle_configurations: {}", e))?;

    let browser_installations_deleted = tx
        .execute("DELETE FROM browser_installations", [])
        .map_err(|e| format!("Failed to purge browser_installations: {}", e))?;

    let devices_deleted = tx
        .execute("DELETE FROM devices", [])
        .map_err(|e| format!("Failed to purge devices: {}", e))?;

    let _ = tx.execute("DELETE FROM daily_browser_domain_aggregates", []);
    let _ = tx.execute("DELETE FROM website_sessions", []);
    let _ = tx.execute("DELETE FROM website_duration_checkpoints", []);

    // Reset tracking_settings to baseline default unconsented state inside the atomic transaction
    tx.execute("DELETE FROM tracking_settings", [])
        .map_err(|e| format!("Failed to clear tracking_settings: {}", e))?;

    tx.execute(
        "INSERT INTO tracking_settings (
            id, user_id, device_id,
            app_consent, website_consent, idle_consent, youtube_consent,
            app_tracking_enabled, website_tracking_enabled, idle_detection_enabled, youtube_tracking_enabled,
            idle_threshold_minutes, ask_when_returning, focus_reminders_enabled,
            tracking_detail_level, is_paused, pause_until,
            excluded_apps, excluded_domains,
            local_retention_days, tombstone_retention_days,
            cloud_sync_enabled, encrypt_at_rest, sync_status,
            version, created_at, updated_at,
            cycle_reset_time, cycle_timezone, cycle_configuration_version, week_start_day,
            launch_on_windows_startup
        ) VALUES (
            'set_default', 'user_default', 'device_desktop_local',
            'prompt', 'prompt', 'prompt', 'prompt',
            0, 0, 0, 0,
            5, 1, 0,
            'basic', 0, NULL,
            '[]', '[]',
            0, 30, -- local_retention_days = 0 (permanent retention by default)
            0, 1, 'local_only',
            1, datetime('now'), datetime('now'),
            '00:00', 'auto', 1, 'monday',
            0
        )",
        [],
    ).map_err(|e| format!("Failed to reset default tracking_settings: {}", e))?;

    tx.commit()
        .map_err(|e| format!("Failed to commit user data purge transaction: {}", e))?;

    let total_records_deleted = study_sessions_deleted
        + study_resources_deleted
        + study_goals_deleted
        + goal_achievement_events_deleted
        + activity_sessions_deleted
        + daily_app_aggregates_deleted
        + daily_domain_aggregates_deleted
        + daily_idle_aggregates_deleted
        + idle_sessions_deleted
        + manual_activity_entries_deleted
        + active_cycle_deltas_deleted
        + daily_domain_observations_deleted
        + saved_reports_deleted
        + classification_rules_deleted
        + sync_queue_deleted
        + sync_conflicts_deleted
        + sync_watermarks_deleted
        + cycle_configurations_deleted
        + browser_installations_deleted
        + devices_deleted;

    Ok(PurgeSummary {
        activity_sessions_deleted,
        daily_app_aggregates_deleted,
        daily_domain_aggregates_deleted,
        daily_idle_aggregates_deleted,
        idle_sessions_deleted,
        manual_activity_entries_deleted,
        study_sessions_deleted,
        study_resources_deleted,
        study_goals_deleted,
        goal_achievement_events_deleted,
        saved_reports_deleted,
        classification_rules_deleted,
        active_cycle_deltas_deleted,
        daily_domain_observations_deleted,
        sync_queue_deleted,
        sync_conflicts_deleted,
        sync_watermarks_deleted,
        cycle_configurations_deleted,
        browser_installations_deleted,
        devices_deleted,
        total_records_deleted,
        wal_checkpoint: None,
        vacuum_completed: false,
    })
}

// ----------------- WEBSITE DURATION TRACKING QUERIES (Phase 5) -----------------

/// Queries the authoritative browser application foreground seconds for the specified cycle date and browser family.
/// Inspects daily_app_aggregates first, falling back to activity_sessions for uncommitted intraday sessions.
pub fn get_authoritative_browser_foreground_seconds(
    conn: &Connection,
    cycle_date: &str,
    browser_family: &str,
) -> Result<i64, String> {
    let exe_names: &[&str] = match browser_family {
        "chrome" => &["chrome.exe", "chrome"],
        "firefox" => &["firefox.exe", "firefox"],
        "edge" => &["msedge.exe", "edge", "msedge"],
        "brave" => &["brave.exe", "brave"],
        "opera" => &["opera.exe", "opera"],
        "vivaldi" => &["vivaldi.exe", "vivaldi"],
        _ => return Ok(0),
    };

    let exe_placeholders = exe_names.iter().map(|_| "?").collect::<Vec<_>>().join(",");
    let app_query = format!(
        "SELECT COALESCE(SUM(total_seconds), 0) FROM daily_app_aggregates \
         WHERE date = ?1 AND deleted_at IS NULL AND LOWER(app_name) IN ({})",
        exe_placeholders
    );

    let mut stmt = conn.prepare(&app_query).map_err(|e| e.to_string())?;
    let mut params: Vec<&dyn rusqlite::ToSql> = vec![&cycle_date as &dyn rusqlite::ToSql];
    for exe in exe_names {
        params.push(exe as &dyn rusqlite::ToSql);
    }

    let aggregate: i64 = stmt.query_row(params.as_slice(), |r| r.get(0)).map_err(|e| e.to_string())?;
    let config = conn.query_row(
        "SELECT cycle_reset_time, cycle_timezone FROM tracking_settings LIMIT 1", [],
        |row| Ok(crate::tracker::cycle::CycleConfig {
            reset_time: row.get(0)?, timezone: row.get(1)?, ..Default::default()
        }),
    );
    let config = match config {
        Ok(config) => config,
        Err(rusqlite::Error::QueryReturnedNoRows) => Default::default(),
        Err(err) => return Err(err.to_string()),
    };
    let bounds = crate::tracker::cycle::get_cycle_bounds(cycle_date, &config)?;
    let sess_query = format!(
        "SELECT COALESCE(ROUND(SUM(MIN(duration_seconds,
         MAX(0, (MIN(julianday(end_time), julianday(?2)) - MAX(julianday(start_time), julianday(?1))) * 86400)))), 0)
         FROM activity_sessions WHERE source_type = 'app' AND source = 'desktop_agent' AND deleted_at IS NULL
         AND LOWER(app_name) IN ({}) AND julianday(start_time) < julianday(?2) AND julianday(end_time) > julianday(?1)",
        exe_placeholders
    );
    let mut args: Vec<&dyn ToSql> = vec![&bounds.start_utc, &bounds.end_utc];
    for exe in exe_names { args.push(exe); }
    let detailed: f64 = conn.query_row(&sess_query, args.as_slice(), |r| r.get(0)).map_err(|e| e.to_string())?;
    Ok(aggregate.max(detailed as i64))
}

/// Records a website duration delta within the authoritative browser foreground session.
/// Enforces domain normalization, non-negative duration, idempotent deduplication,
/// and underlying accounting ceiling (website duration cannot exceed authoritative browser screen time).
pub fn record_website_duration_delta(
    conn: &Connection,
    cycle_date: &str,
    browser_family: &str,
    domain: &str,
    duration_delta_seconds: i64,
    session_id: Option<&str>,
    start_time: Option<&str>,
    end_time: Option<&str>,
    detail_level: Option<&str>,
    now: Option<&str>,
) -> Result<Value, String> {
    record_website_duration_delta_with_url(
        conn,
        cycle_date,
        browser_family,
        domain,
        duration_delta_seconds,
        session_id,
        start_time,
        end_time,
        detail_level,
        now,
        None,
    )
}

/// Helper to resolve classification and category using exact YouTube precedence
/// (Video > Verified Playlist > Verified Channel > URL/Domain fallback).
pub fn classify_website_or_url_with_youtube(
    conn: &Connection,
    domain: &str,
    url: Option<&str>,
    video_id: Option<&str>,
    playlist_id: Option<&str>,
    channel_id: Option<&str>,
) -> (String, String) {
    classify_website_or_url_with_youtube_candidates(conn, domain, url, video_id, playlist_id, channel_id, None)
}

pub fn classify_website_or_url_with_youtube_candidates(
    conn: &Connection,
    domain: &str,
    url: Option<&str>,
    video_id: Option<&str>,
    playlist_id: Option<&str>,
    channel_id: Option<&str>,
    channel_alt: Option<&str>,
) -> (String, String) {
    classify_observed_website(conn, domain, url, video_id, playlist_id, channel_id, channel_alt, None)
}

pub(crate) fn parse_utc_ms(ts: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(ts.trim())
        .ok()
        .map(|dt| dt.timestamp_millis())
}

pub(crate) fn format_utc_ms(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms)
        .map(|dt| dt.to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
        .unwrap_or_else(|| "1970-01-01T00:00:00.000Z".to_string())
}

#[derive(Clone, Debug)]
pub(crate) struct EffectiveRuleSnapshot {
    pub(crate) rule_id: String,
    pub(crate) target_type: String,
    pub(crate) match_pattern: String,
    pub(crate) classification: String,
    pub(crate) category: String,
    pub(crate) priority: i64,
}

fn has_rule_history_table(conn: &Connection) -> bool {
    conn.query_row(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'classification_rule_history'",
        [],
        |_| Ok(true),
    )
    .unwrap_or(false)
}

pub(crate) fn load_effective_rules_at(conn: &Connection, at_ms: i64) -> Option<Vec<EffectiveRuleSnapshot>> {
    if !has_rule_history_table(conn) {
        return None;
    }
    let at_iso = format_utc_ms(at_ms);
    let mut stmt = conn
        .prepare(
            "SELECT history_id, rule_id, target_type, match_pattern, classification, category, priority, is_enabled, deleted_at, effective_from, effective_to
             FROM classification_rule_history
             WHERE effective_from <= ?1
               AND (effective_to IS NULL OR effective_to > ?1)
             ORDER BY history_id DESC",
        )
        .ok()?;
    let rows = stmt
        .query_map(params![at_iso], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, i64>(6)?,
                row.get::<_, i64>(7)?,
                row.get::<_, Option<String>>(8)?,
                row.get::<_, String>(9)?,
                row.get::<_, Option<String>>(10)?,
            ))
        })
        .ok()?;

    let mut seen_rules = std::collections::HashSet::<String>::new();
    let mut active: Vec<EffectiveRuleSnapshot> = Vec::new();
    let mut any_history = false;
    for r in rows.flatten() {
        any_history = true;
        let (_hid, rule_id, target_type, match_pattern, classification, category, priority, is_enabled, deleted_at, eff_from, eff_to) = r;
        let Some(from_ms) = parse_utc_ms(&eff_from) else { continue; };
        if from_ms > at_ms {
            continue;
        }
        if let Some(ref et) = eff_to {
            if let Some(to_ms) = parse_utc_ms(et) {
                if to_ms <= at_ms {
                    continue;
                }
            }
        }
        if !seen_rules.insert(rule_id.clone()) {
            continue;
        }
        if is_enabled == 1 && deleted_at.is_none() {
            active.push(EffectiveRuleSnapshot {
                rule_id,
                target_type,
                match_pattern,
                classification,
                category,
                priority,
            });
        }
    }
    if !any_history {
        // Distinguish empty history from pre-existing rules before v13 migration baseline:
        // only fall back to None when the history table itself is completely empty.
        let total_rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM classification_rule_history", [], |r| r.get(0))
            .unwrap_or(0);
        if total_rows == 0 {
            return None;
        }
        return Some(Vec::new());
    }
    active.sort_by(|a, b| a.priority.cmp(&b.priority).then_with(|| a.rule_id.cmp(&b.rule_id)));
    Some(active)
}

pub(crate) fn collect_rule_boundaries_in_interval(conn: &Connection, st_ms: i64, et_ms: i64) -> Vec<i64> {
    let mut bounds = vec![st_ms, et_ms];
    if et_ms <= st_ms || !has_rule_history_table(conn) {
        return bounds;
    }
    let st_iso = format_utc_ms(st_ms);
    let et_iso = format_utc_ms(et_ms);
    if let Ok(mut stmt) = conn.prepare(
        "SELECT effective_from AS ts FROM classification_rule_history
         WHERE target_type IN ('url_pattern', 'domain', 'app')
           AND effective_from > ?1 AND effective_from < ?2
         UNION ALL
         SELECT effective_to AS ts FROM classification_rule_history
         WHERE target_type IN ('url_pattern', 'domain', 'app')
           AND effective_to IS NOT NULL AND effective_to > ?1 AND effective_to < ?2",
    ) {
        if let Ok(rows) = stmt.query_map(params![st_iso, et_iso], |row| row.get::<_, String>(0)) {
            for ts_str in rows.flatten() {
                if let Some(ms) = parse_utc_ms(&ts_str) {
                    if ms > st_ms && ms < et_ms {
                        bounds.push(ms);
                    }
                }
            }
        }
    }
    bounds.sort_unstable();
    bounds.dedup();
    bounds
}

pub(crate) fn allocate_segment_seconds(bounds: &[i64], total_seconds: i64) -> Vec<i64> {
    let seg_count = bounds.len().saturating_sub(1);
    if seg_count == 0 || total_seconds <= 0 {
        return Vec::new();
    }
    if seg_count == 1 {
        return vec![total_seconds];
    }
    let total_span_ms = (bounds[seg_count] - bounds[0]).max(1) as i128;
    let mut alloc = vec![0_i64; seg_count];
    let mut remainders: Vec<(i128, usize)> = Vec::with_capacity(seg_count);
    let mut assigned: i64 = 0;

    for i in 0..seg_count {
        let span_ms = (bounds[i + 1] - bounds[i]).max(0) as i128;
        let numer = (total_seconds as i128) * span_ms;
        let base = (numer / total_span_ms) as i64;
        let rem = numer % total_span_ms;
        alloc[i] = base;
        assigned += base;
        remainders.push((rem, i));
    }

    let mut leftover = total_seconds - assigned;
    // Unbiased tie-breaker alternating by checkpoint start second parity so .500s splits do not favor earlier/later rules
    let phase = (bounds[0].div_euclid(1000)).rem_euclid(seg_count as i64) as usize;
    remainders.sort_by(|a, b| {
        b.0.cmp(&a.0).then_with(|| {
            let da = (a.1 + seg_count - phase) % seg_count;
            let db = (b.1 + seg_count - phase) % seg_count;
            da.cmp(&db)
        })
    });
    let mut idx = 0;
    while leftover > 0 && idx < remainders.len() {
        alloc[remainders[idx].1] += 1;
        leftover -= 1;
        idx += 1;
    }
    alloc
}

fn classify_observed_website(
    conn: &Connection,
    domain: &str,
    url: Option<&str>,
    video_id: Option<&str>,
    playlist_id: Option<&str>,
    channel_id: Option<&str>,
    channel_alt: Option<&str>,
    browser: Option<&str>,
) -> (String, String) {
    classify_observed_website_at(conn, domain, url, video_id, playlist_id, channel_id, channel_alt, browser, None)
}

fn classify_observed_website_at(
    conn: &Connection,
    domain: &str,
    url: Option<&str>,
    video_id: Option<&str>,
    playlist_id: Option<&str>,
    channel_id: Option<&str>,
    channel_alt: Option<&str>,
    browser: Option<&str>,
    at_ms: Option<i64>,
) -> (String, String) {
    let mut channel_patterns: Vec<String> = Vec::new();
    for ch in [channel_id, channel_alt].into_iter().flatten() {
        let trimmed = ch.trim();
        if !trimmed.is_empty() {
            let canonical = if trimmed.starts_with('@') {
                trimmed.to_lowercase()
            } else {
                trimmed.to_string()
            };
            let pat = format!("youtube:channel:{}", canonical);
            if !channel_patterns.contains(&pat) {
                channel_patterns.push(pat);
            }
        }
    }

    let candidates: Vec<Vec<String>> = vec![
        video_id
            .map(|v| v.trim())
            .filter(|v| !v.is_empty())
            .map(|v| vec![format!("youtube:{}", v), format!("youtube:video:{}", v)])
            .unwrap_or_default(),
        playlist_id
            .map(|p| p.trim())
            .filter(|p| !p.is_empty())
            .map(|p| vec![format!("youtube:playlist:{}", p)])
            .unwrap_or_default(),
        channel_patterns,
    ];

    let effective_rules = at_ms.and_then(|ms| load_effective_rules_at(conn, ms));

    for tier in candidates {
        // Exact case-sensitive match for opaque IDs (and canonical lowercase for @handles)
        for pat in &tier {
            let matches: Vec<(String, String)> = if let Some(ref rules) = effective_rules {
                rules
                    .iter()
                    .filter(|r| r.target_type == "url_pattern" && r.match_pattern == *pat)
                    .map(|r| (r.classification.clone(), r.category.clone()))
                    .collect()
            } else {
                let mut stmt = match conn.prepare(
                    "SELECT classification, category FROM classification_rules
                     WHERE target_type = 'url_pattern' AND match_pattern = ?1
                       AND is_enabled = 1 AND deleted_at IS NULL
                     ORDER BY priority ASC"
                ) {
                    Ok(s) => s,
                    Err(_) => continue,
                };
                stmt.query_map(params![pat], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
                    .ok()
                    .map(|rows| rows.filter_map(|r| r.ok()).collect())
                    .unwrap_or_default()
            };
            if matches.len() == 1 {
                return matches.into_iter().next().unwrap();
            }
            if matches.len() > 1 {
                let first = &matches[0];
                let all_agree = matches.iter().all(|m| m.0 == first.0 && m.1 == first.1);
                if all_agree {
                    return first.clone();
                }
                // Conflicting duplicates: quarantine disputed identity and fall back to next applicable tier
                break;
            }
        }
    }

    classify_website_fallback_at(conn, domain, url, browser, video_id.is_none(), effective_rules.as_deref())
}

/// Helper to resolve classification and category for a website or URL from classification_rules
pub fn classify_website_or_url(conn: &Connection, domain: &str, url: Option<&str>) -> (String, String) {
    classify_website_fallback_at(conn, domain, url, None, true, None)
}

fn classify_website_fallback_at(
    conn: &Connection,
    domain: &str,
    url: Option<&str>,
    browser: Option<&str>,
    extract_video: bool,
    effective_rules: Option<&[EffectiveRuleSnapshot]>,
) -> (String, String) {
    let domain_lower = domain.to_lowercase();

    // 1. If URL is present, look for matching url_pattern
    if let Some(u) = url {
        let u_lower = u.to_lowercase();
        let domain_is_yt = domain_lower == "youtube.com" || domain_lower == "youtu.be" || domain_lower.ends_with(".youtube.com");
        let extracted_vid: Option<String> = if extract_video && domain_is_yt {
            // Only extract explicit video IDs (/watch?v=..., youtu.be/..., /shorts/...) for exact case-sensitive matching.
            let mut vid: Option<String> = None;
            if let Some(idx) = u.find("v=") {
                let rest = &u[idx + 2..];
                let candidate: String = rest.chars().take_while(|c| *c != '&' && *c != '#').collect();
                if candidate.len() == 11 {
                    vid = Some(candidate);
                }
            } else if u_lower.contains("youtu.be/") {
                if let Some(idx) = u_lower.find("youtu.be/") {
                    let rest = &u[idx + "youtu.be/".len()..];
                    let candidate: String = rest.chars().take_while(|c| *c != '?' && *c != '&' && *c != '/' && *c != '#').collect();
                    if candidate.len() == 11 {
                        vid = Some(candidate);
                    }
                }
            }
            vid
        } else {
            None
        };

        if let Some(ref vid) = extracted_vid {
            let p1 = format!("youtube:{}", vid);
            let p2 = format!("youtube:video:{}", vid);
            if let Some(rules) = effective_rules {
                if let Some(r) = rules.iter().find(|r| r.target_type == "url_pattern" && (r.match_pattern == p1 || r.match_pattern == p2)) {
                    return (r.classification.clone(), r.category.clone());
                }
            } else if let Ok(mut stmt) = conn.prepare(
                "SELECT classification, category FROM classification_rules
                 WHERE target_type = 'url_pattern' AND is_enabled = 1 AND deleted_at IS NULL
                   AND (match_pattern = ?1 OR match_pattern = ?2)
                 ORDER BY priority ASC LIMIT 1"
            ) {
                if let Ok(res) = stmt.query_row(params![p1, p2], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
                }) {
                    return res;
                }
            }
        }

        if let Some(rules) = effective_rules {
            for r in rules.iter().filter(|r| r.target_type == "url_pattern") {
                if r.match_pattern.to_lowercase().starts_with("youtube:") {
                    continue;
                }
                let clean_pat = r.match_pattern.to_lowercase();
                if clean_pat.len() >= 3 && u_lower.contains(&clean_pat) {
                    return (r.classification.clone(), r.category.clone());
                }
            }
        } else if let Ok(mut stmt) = conn.prepare(
            "SELECT match_pattern, classification, category FROM classification_rules
             WHERE target_type = 'url_pattern' AND is_enabled = 1 AND deleted_at IS NULL
             ORDER BY priority ASC"
        ) {
            let mut rows = stmt.query([]).ok();
            if let Some(ref mut r_iter) = rows {
                while let Ok(Some(row)) = r_iter.next() {
                    let pat: String = row.get::<_, String>(0).unwrap_or_default();
                    // YouTube url_pattern rules require verified IDs in classify_website_or_url_with_youtube_candidates,
                    // never unverified URL substring matching.
                    if pat.to_lowercase().starts_with("youtube:") {
                        continue;
                    }
                    let clean_pat = pat.to_lowercase();
                    if clean_pat.len() >= 3 && u_lower.contains(&clean_pat) {
                        let c: String = row.get(1).unwrap_or_else(|_| "Neutral".to_string());
                        let cat: String = row.get(2).unwrap_or_else(|_| "Browsing".to_string());
                        return (c, cat);
                    }
                }
            }
        }
    }

    // 2. Query domain rule
    if let Some(rules) = effective_rules {
        if let Some(r) = rules.iter().find(|r| {
            if r.target_type != "domain" {
                return false;
            }
            let pat = r.match_pattern.to_lowercase();
            pat == domain_lower || domain_lower.ends_with(&format!(".{}", pat))
        }) {
            return (r.classification.clone(), r.category.clone());
        }
    } else if let Ok(mut stmt) = conn.prepare(
        "SELECT classification, category FROM classification_rules
         WHERE target_type = 'domain' AND is_enabled = 1 AND deleted_at IS NULL
           AND (LOWER(match_pattern) = ?1 OR ?1 LIKE '%.' || LOWER(match_pattern))
         ORDER BY priority ASC LIMIT 1"
    ) {
        if let Ok(res) = stmt.query_row(params![domain_lower], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        }) {
            return res;
        }
    }

    if let Some(family) = browser {
        let exe = match family {
            "edge" => "msedge.exe".to_owned(),
            other => format!("{}.exe", other),
        };
        if let Some(rules) = effective_rules {
            let fam_lower = family.to_lowercase();
            if let Some(r) = rules.iter().find(|r| {
                if r.target_type != "app" {
                    return false;
                }
                let pat = r.match_pattern.to_lowercase();
                pat == exe || pat == fam_lower
            }) {
                return (r.classification.clone(), r.category.clone());
            }
        } else if let Ok(result) = conn.query_row(
            "SELECT classification, category FROM classification_rules
             WHERE target_type = 'app' AND is_enabled = 1 AND deleted_at IS NULL
               AND LOWER(match_pattern) IN (?1, ?2)
             ORDER BY priority ASC, updated_at DESC, id ASC LIMIT 1",
            params![exe, family], |row| Ok((row.get(0)?, row.get(1)?)),
        ) { return result; }
    }
    ("Neutral".to_string(), "Browsing".to_string())
}

pub fn record_website_duration_delta_with_url(
    conn: &Connection,
    cycle_date: &str,
    browser_family: &str,
    domain: &str,
    duration_delta_seconds: i64,
    session_id: Option<&str>,
    start_time: Option<&str>,
    end_time: Option<&str>,
    detail_level: Option<&str>,
    now: Option<&str>,
    url: Option<&str>,
) -> Result<Value, String> {
    record_website_duration_delta_with_youtube(
        conn,
        cycle_date,
        browser_family,
        domain,
        duration_delta_seconds,
        session_id,
        start_time,
        end_time,
        detail_level,
        now,
        url,
        None,
        None,
        None,
    )
}

pub fn record_website_duration_delta_with_youtube(
    conn: &Connection,
    cycle_date: &str,
    browser_family: &str,
    domain: &str,
    duration_delta_seconds: i64,
    session_id: Option<&str>,
    start_time: Option<&str>,
    end_time: Option<&str>,
    detail_level: Option<&str>,
    now: Option<&str>,
    url: Option<&str>,
    video_id: Option<&str>,
    playlist_id: Option<&str>,
    channel_id: Option<&str>,
) -> Result<Value, String> {
    record_website_duration_delta_with_youtube_and_handle(
        conn,
        cycle_date,
        browser_family,
        domain,
        duration_delta_seconds,
        session_id,
        start_time,
        end_time,
        detail_level,
        now,
        url,
        video_id,
        playlist_id,
        channel_id,
        None,
    )
}

pub fn record_website_duration_delta_with_youtube_and_handle(
    conn: &Connection,
    cycle_date: &str,
    browser_family: &str,
    domain: &str,
    duration_delta_seconds: i64,
    session_id: Option<&str>,
    start_time: Option<&str>,
    end_time: Option<&str>,
    detail_level: Option<&str>,
    now: Option<&str>,
    url: Option<&str>,
    video_id: Option<&str>,
    playlist_id: Option<&str>,
    channel_id: Option<&str>,
    channel_alt: Option<&str>,
) -> Result<Value, String> {
    validate_cycle_date(cycle_date)?;
    let bf = validate_browser_family(browser_family)?;
    let d = validate_normalized_domain(domain)?;

    if duration_delta_seconds < 0 {
        return Err(format!("Invalid negative duration delta: {}", duration_delta_seconds));
    }

    let current_now = match now {
        Some(n) => n.to_string(),
        None => get_utc_now(conn),
    };

    let et_str = end_time.unwrap_or(&current_now);
    let checkpoint_id = session_id.map(|s| format!("{}_{}", s, et_str));
    let start_dedup_id = match (session_id, start_time) {
        (Some(s), Some(st)) if !s.trim().is_empty() && !st.trim().is_empty() => {
            Some(format!("{}__st__{}", s, st))
        }
        _ => None,
    };

    // 1. Idempotency & Duplicate/Overlap Check: Drop exact retries or concurrent race duplicates
    // sharing the same (session_id, end_time) or (session_id, start_time) or overlapping session window.
    let mut is_duplicate = false;
    if let Some(ref cid) = checkpoint_id {
        is_duplicate = conn.query_row(
            "SELECT 1 FROM website_duration_checkpoints WHERE checkpoint_id = ?1",
            params![cid],
            |_| Ok(true),
        ).unwrap_or(false);
    }
    if !is_duplicate {
        if let Some(ref sd_id) = start_dedup_id {
            is_duplicate = conn.query_row(
                "SELECT 1 FROM website_duration_checkpoints WHERE checkpoint_id = ?1",
                params![sd_id],
                |_| Ok(true),
            ).unwrap_or(false);
        }
    }
    if !is_duplicate {
        if let (Some(sid), Some(st), Some(et)) = (session_id, start_time, end_time) {
            if !sid.trim().is_empty() && !st.trim().is_empty() && !et.trim().is_empty() {
                is_duplicate = conn.query_row(
                    "SELECT 1 FROM website_sessions \
                     WHERE id LIKE (?1 || '_%') AND domain = ?2 AND browser_family = ?3 \
                       AND datetime(start_time) < datetime(?5) AND datetime(end_time) > datetime(?4) \
                     LIMIT 1",
                    params![sid, d, bf, st, et],
                    |_| Ok(true),
                ).unwrap_or(false);
            }
        }
    }

    if is_duplicate {
        let total_active_seconds: i64 = conn.query_row(
            "SELECT COALESCE(SUM(active_seconds), 0) FROM daily_browser_domain_aggregates WHERE cycle_date = ?1 AND browser_family = ?2 AND domain = ?3",
            params![cycle_date, bf, d],
            |r| r.get(0),
        ).unwrap_or(0);

        return Ok(json!({
            "status": "already_recorded",
            "cycleDate": cycle_date,
            "browserFamily": bf,
            "domain": d,
            "activeSeconds": total_active_seconds,
            "recordedDelta": 0,
            "requestedDelta": duration_delta_seconds,
            "message": "Duplicate or overlapping interval checkpoint ignored"
        }));
    }

    // 2. Authoritative Browser Foreground Ceiling: Website duration must never exceed browser screen time
    // If browser foreground time is 0 (or not yet established), creditable delta is strictly 0 (unclassified)
    let total_browser_fg = get_authoritative_browser_foreground_seconds(conn, cycle_date, bf)?;
    let current_attributed: i64 = conn.query_row(
        "SELECT COALESCE(SUM(active_seconds), 0) FROM daily_browser_domain_aggregates WHERE cycle_date = ?1 AND browser_family = ?2",
        params![cycle_date, bf],
        |r| r.get(0),
    ).unwrap_or(0);

    let creditable_delta = if total_browser_fg > 0 {
        let unallocated = total_browser_fg.saturating_sub(current_attributed);
        duration_delta_seconds.min(unallocated)
    } else {
        0
    };

    if creditable_delta <= 0 {
        let total_active_seconds: i64 = conn.query_row(
            "SELECT COALESCE(SUM(active_seconds), 0) FROM daily_browser_domain_aggregates WHERE cycle_date = ?1 AND browser_family = ?2 AND domain = ?3",
            params![cycle_date, bf, d],
            |r| r.get(0),
        ).unwrap_or(0);

        return Ok(json!({
            "status": "capped_unallocated",
            "cycleDate": cycle_date,
            "browserFamily": bf,
            "domain": d,
            "activeSeconds": total_active_seconds,
            "recordedDelta": 0,
            "requestedDelta": duration_delta_seconds,
            "message": "Website duration reached authoritative browser screen time limit"
        }));
    }

    #[derive(Clone)]
    struct SplitSeg {
        start_iso: String,
        end_iso: String,
        duration_seconds: i64,
        classification: String,
        category: String,
    }

    let st = start_time.unwrap_or(&current_now);
    let capped_end = if creditable_delta < duration_delta_seconds {
        chrono::DateTime::parse_from_rfc3339(st).ok()
            .map(|t| (t + chrono::Duration::seconds(creditable_delta)).to_rfc3339())
    } else { None };
    let et = capped_end.as_deref().unwrap_or(et_str);

    // Partition creditable checkpoint dynamically across committed classification_rule_history boundaries
    // for BOTH Basic Mode aggregate buckets and Detailed Mode session rows.
    let mut merged_segments: Vec<SplitSeg> = Vec::new();
    if let (Some(st_ms), Some(et_ms)) = (parse_utc_ms(st), parse_utc_ms(et)) {
        if et_ms > st_ms {
            let bounds = collect_rule_boundaries_in_interval(conn, st_ms, et_ms);
            let sec_alloc = allocate_segment_seconds(&bounds, creditable_delta);
            for (i, dur_sec) in sec_alloc.into_iter().enumerate() {
                if dur_sec <= 0 {
                    continue;
                }
                let sub_st_ms = bounds[i];
                let sub_et_ms = bounds[i + 1];
                let (seg_cls, seg_cat) = classify_observed_website_at(
                    conn,
                    &d,
                    url,
                    video_id,
                    playlist_id,
                    channel_id,
                    channel_alt,
                    Some(bf),
                    Some(sub_st_ms),
                );
                if let Some(last) = merged_segments.last_mut() {
                    if last.classification == seg_cls && last.category == seg_cat {
                        last.end_iso = format_utc_ms(sub_et_ms);
                        last.duration_seconds += dur_sec;
                        continue;
                    }
                }
                merged_segments.push(SplitSeg {
                    start_iso: format_utc_ms(sub_st_ms),
                    end_iso: format_utc_ms(sub_et_ms),
                    duration_seconds: dur_sec,
                    classification: seg_cls,
                    category: seg_cat,
                });
            }
        }
    }

    if merged_segments.is_empty() {
        let (sess_classification, sess_category) = classify_observed_website_at(
            conn,
            &d,
            url,
            video_id,
            playlist_id,
            channel_id,
            channel_alt,
            Some(bf),
            parse_utc_ms(st),
        );
        merged_segments.push(SplitSeg {
            start_iso: st.to_string(),
            end_iso: et.to_string(),
            duration_seconds: creditable_delta,
            classification: sess_classification,
            category: sess_category,
        });
    }

    // 3. Upsert each classification/category bucket into daily_browser_domain_aggregates (v14 PK)
    let agg_sql = r#"
        INSERT INTO daily_browser_domain_aggregates (
            cycle_date, browser_family, domain, active_seconds, category, classification, created_at, updated_at
        )
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)
        ON CONFLICT(cycle_date, browser_family, domain, classification, category)
        DO UPDATE SET
            active_seconds = active_seconds + excluded.active_seconds,
            updated_at = excluded.updated_at
    "#;
    for seg in &merged_segments {
        conn.execute(
            agg_sql,
            params![cycle_date, bf, d, seg.duration_seconds, seg.category, seg.classification, current_now],
        )
        .map_err(|e| format!("Failed to upsert daily_browser_domain_aggregates: {}", e))?;
    }

    // 4. Record checkpoint tokens in website_duration_checkpoints for deduplication across all modes
    if let Some(ref cid) = checkpoint_id {
        conn.execute(
            "INSERT OR IGNORE INTO website_duration_checkpoints (checkpoint_id, cycle_date, created_at) VALUES (?1, ?2, ?3)",
            params![cid, cycle_date, current_now],
        ).map_err(|e| e.to_string())?;
    }
    if let Some(ref sd_id) = start_dedup_id {
        conn.execute(
            "INSERT OR IGNORE INTO website_duration_checkpoints (checkpoint_id, cycle_date, created_at) VALUES (?1, ?2, ?3)",
            params![sd_id, cycle_date, current_now],
        ).map_err(|e| e.to_string())?;
    }

    // 5. Also record in daily_domain_observations for presence consistency
    upsert_daily_domain_observation(conn, cycle_date, bf, &d, Some(&current_now))?;

    // 6. If detailed mode, record in website_sessions (Basic Mode Privacy Invariant: ZERO session rows in basic mode)
    if detail_level == Some("detailed") && creditable_delta > 0 {
        let sess_id = checkpoint_id.unwrap_or_else(|| {
            format!("websess_{}_{}_{}", cycle_date.replace('-', ""), bf, d.replace('.', "_"))
        });

        let sess_sql = r#"
            INSERT INTO website_sessions (
                id, cycle_date, browser_family, domain, start_time, end_time, duration_seconds, is_final, created_at
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8)
            ON CONFLICT(id) DO UPDATE SET
                end_time = excluded.end_time,
                duration_seconds = duration_seconds + excluded.duration_seconds
        "#;
        conn.execute(sess_sql, params![sess_id, cycle_date, bf, d, st, et, creditable_delta, current_now]).map_err(|e| e.to_string())?;

        let app_name = match bf {
            "chrome" => "Google Chrome",
            "firefox" => "Mozilla Firefox",
            "edge" => "Microsoft Edge",
            "brave" => "Brave",
            "opera" => "Opera",
            "vivaldi" => "Vivaldi",
            _ => "Browser",
        };
        let canonical_ch = channel_alt
            .or(channel_id)
            .filter(|c| c.len() == 24 && c.starts_with("UC") && c.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'));

        let as_sql = r#"
            INSERT INTO activity_sessions (
                id, user_id, device_id, source, source_type, app_name, domain, start_time, end_time, duration_seconds, detail_level, url, video_id, playlist_id, channel_id, canonical_channel_id, classification, category, sync_status, version, created_at, updated_at
            )
            VALUES (?1, 'usr_local_default', 'dev_desktop_local', 'browser_extension', 'website', ?2, ?3, ?4, ?5, ?6, 'detailed', ?7, ?8, ?9, ?10, ?14, ?11, ?12, 'local_only', 1, ?13, ?13)
            ON CONFLICT(id) DO UPDATE SET
                end_time = excluded.end_time,
                duration_seconds = duration_seconds + excluded.duration_seconds,
                url = COALESCE(excluded.url, activity_sessions.url),
                video_id = COALESCE(excluded.video_id, activity_sessions.video_id),
                playlist_id = COALESCE(excluded.playlist_id, activity_sessions.playlist_id),
                channel_id = COALESCE(excluded.channel_id, activity_sessions.channel_id),
                canonical_channel_id = excluded.canonical_channel_id,
                classification = excluded.classification,
                category = excluded.category,
                updated_at = excluded.updated_at
        "#;
        let multi = merged_segments.len() > 1;
        for (idx, seg) in merged_segments.into_iter().enumerate() {
            let row_id = if multi {
                format!("{}_seg{}", sess_id, idx)
            } else {
                sess_id.clone()
            };
            let sess_cls = if seg.classification == "Study" { "Productive" } else { seg.classification.as_str() };
            conn.execute(
                as_sql,
                params![
                    row_id,
                    app_name,
                    d,
                    seg.start_iso,
                    seg.end_iso,
                    seg.duration_seconds,
                    url,
                    video_id,
                    playlist_id,
                    channel_id,
                    sess_cls,
                    seg.category,
                    current_now,
                    canonical_ch
                ],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    // 6. Return the new accumulated active_seconds for this (cycle_date, browser_family, domain)
    let total_active_seconds: i64 = conn.query_row(
        "SELECT COALESCE(SUM(active_seconds), 0) FROM daily_browser_domain_aggregates WHERE cycle_date = ?1 AND browser_family = ?2 AND domain = ?3",
        params![cycle_date, bf, d],
        |r| r.get(0),
    ).unwrap_or(creditable_delta);

    let status = if creditable_delta < duration_delta_seconds {
        "partially_capped"
    } else {
        "recorded"
    };

    Ok(json!({
        "status": status,
        "cycleDate": cycle_date,
        "browserFamily": bf,
        "domain": d,
        "activeSeconds": total_active_seconds,
        "recordedDelta": creditable_delta,
        "requestedDelta": duration_delta_seconds
    }))
}

/// Retrieves cross-browser website usage summaries across specified cycle dates.
/// Combines usage into one domain total while preserving the per-browser breakdown.
pub fn get_website_usage_summary(
    conn: &Connection,
    cycle_dates: &[String],
    browser_family_filter: Option<&str>,
) -> Result<Vec<Value>, String> {
    if cycle_dates.is_empty() {
        return Ok(Vec::new());
    }

    for cd in cycle_dates {
        validate_cycle_date(cd)?;
    }

    let placeholders = cycle_dates.iter().map(|_| "?").collect::<Vec<_>>().join(",");
    let mut query = format!(
        "SELECT domain, browser_family, category, classification, SUM(active_seconds) as total_sec \
         FROM daily_browser_domain_aggregates \
         WHERE cycle_date IN ({}) ",
        placeholders
    );

    if let Some(bf) = browser_family_filter {
        let valid_bf = validate_browser_family(bf)?;
        query.push_str(&format!("AND browser_family = '{}' ", valid_bf));
    }

    query.push_str("GROUP BY domain, browser_family, category, classification ORDER BY total_sec DESC");

    let mut stmt = conn.prepare(&query).map_err(|e| e.to_string())?;
    let params_iter = cycle_dates.iter().map(|s| s as &dyn rusqlite::ToSql).collect::<Vec<_>>();

    struct RowItem {
        domain: String,
        browser_family: String,
        category: String,
        classification: String,
        seconds: i64,
    }

    let rows = stmt.query_map(params_iter.as_slice(), |r| {
        Ok(RowItem {
            domain: r.get(0)?,
            browser_family: r.get(1)?,
            category: r.get(2)?,
            classification: r.get(3)?,
            seconds: r.get(4)?,
        })
    }).map_err(|e| e.to_string())?;

    // Group by domain across browsers
    let mut domain_map: std::collections::BTreeMap<String, (String, String, i64, Vec<Value>)> = std::collections::BTreeMap::new();

    for item_res in rows {
        let item = item_res.map_err(|e| e.to_string())?;
        let entry = domain_map.entry(item.domain.clone()).or_insert_with(|| {
            (item.category.clone(), item.classification.clone(), 0, Vec::new())
        });
        entry.2 += item.seconds;
        entry.3.push(json!({
            "browserFamily": item.browser_family,
            "seconds": item.seconds
        }));
    }

    let mut result: Vec<Value> = domain_map.into_iter().map(|(dom, (cat, cls, total_sec, by_browser))| {
        json!({
            "domain": dom,
            "category": cat,
            "classification": cls,
            "totalSeconds": total_sec,
            "byBrowser": by_browser
        })
    }).collect();

    // Sort descending by totalSeconds
    result.sort_by(|a, b| {
        let sa = a.get("totalSeconds").and_then(|v| v.as_i64()).unwrap_or(0);
        let sb = b.get("totalSeconds").and_then(|v| v.as_i64()).unwrap_or(0);
        sb.cmp(&sa)
    });

    Ok(result)
}

/// Retrieves browser-centric breakdown:
/// Authoritative browser screen time from app tracking, attributed website times, and unclassified remainder.
/// Strictly enforces the NO-DOUBLE-COUNTING invariant (Invariant B, C, F, G).
pub fn get_browser_website_breakdowns(
    conn: &Connection,
    cycle_dates: &[String],
) -> Result<Vec<Value>, String> {
    if cycle_dates.is_empty() {
        return Ok(Vec::new());
    }

    for cd in cycle_dates {
        validate_cycle_date(cd)?;
    }

    let browsers: [(&str, &str, &str, &[&str]); 4] = [
        ("chrome", "Google Chrome", "#4285F4", &["chrome.exe", "chrome"]),
        ("firefox", "Mozilla Firefox", "#FF7139", &["firefox.exe", "firefox"]),
        ("edge", "Microsoft Edge", "#0078D7", &["msedge.exe", "edge", "msedge"]),
        ("brave", "Brave Browser", "#FB542B", &["brave.exe", "brave"]),
    ];

    let placeholders = cycle_dates.iter().map(|_| "?").collect::<Vec<_>>().join(",");
    let mut breakdowns = Vec::new();

    for (fam, display_name, color, exe_names) in browsers {
        // 1. Authoritative browser application foreground time from daily_app_aggregates
        let exe_placeholders = exe_names.iter().map(|_| "?").collect::<Vec<_>>().join(",");
        let app_query = format!(
            "SELECT COALESCE(SUM(total_seconds), 0) FROM daily_app_aggregates \
             WHERE date IN ({}) AND LOWER(app_name) IN ({})",
            placeholders, exe_placeholders
        );

        let mut app_stmt = conn.prepare(&app_query).map_err(|e| e.to_string())?;
        let mut app_params: Vec<&dyn rusqlite::ToSql> = Vec::new();
        for cd in cycle_dates {
            app_params.push(cd as &dyn rusqlite::ToSql);
        }
        for exe in exe_names {
            app_params.push(exe as &dyn rusqlite::ToSql);
        }

        let mut browser_foreground_seconds: i64 = app_stmt.query_row(app_params.as_slice(), |r| r.get(0)).unwrap_or(0);

        // Fallback: check activity_sessions if daily_app_aggregates not yet aggregated
        if browser_foreground_seconds == 0 {
            let sess_query = format!(
                "SELECT COALESCE(SUM(duration_seconds), 0) FROM activity_sessions \
                 WHERE date(start_time) IN ({}) AND LOWER(app_name) IN ({})",
                placeholders, exe_placeholders
            );
            if let Ok(mut sess_stmt) = conn.prepare(&sess_query) {
                browser_foreground_seconds = sess_stmt.query_row(app_params.as_slice(), |r| r.get(0)).unwrap_or(0);
            }
        }

        // 2. Attributed website domains for this browser
        let domain_query = format!(
            "SELECT domain, category, classification, SUM(active_seconds) as total_sec \
             FROM daily_browser_domain_aggregates \
             WHERE cycle_date IN ({}) AND browser_family = ? \
             GROUP BY domain, category, classification \
             ORDER BY total_sec DESC",
            placeholders
        );

        let mut dom_stmt = conn.prepare(&domain_query).map_err(|e| e.to_string())?;
        let mut dom_params: Vec<&dyn rusqlite::ToSql> = Vec::new();
        for cd in cycle_dates {
            dom_params.push(cd as &dyn rusqlite::ToSql);
        }
        dom_params.push(&fam as &dyn rusqlite::ToSql);

        let dom_rows = dom_stmt.query_map(dom_params.as_slice(), |r| {
            let d: String = r.get(0)?;
            let cat: String = r.get(1)?;
            let cls: String = r.get(2)?;
            let sec: i64 = r.get(3)?;
            Ok(json!({
                "domain": d,
                "category": cat,
                "classification": cls,
                "seconds": sec
            }))
        }).map_err(|e| e.to_string())?;

        let mut domains = Vec::new();
        let mut attributed_seconds = 0i64;
        for d_res in dom_rows {
            let d_val = d_res.map_err(|e| e.to_string())?;
            let sec = d_val.get("seconds").and_then(|v| v.as_i64()).unwrap_or(0);
            attributed_seconds += sec;
            domains.push(d_val);
        }

        // Unclassified browser time is strictly the authoritative screen time minus genuine attributed website time
        let unclassified_seconds = browser_foreground_seconds.saturating_sub(attributed_seconds);

        breakdowns.push(json!({
            "browserFamily": fam,
            "displayName": display_name,
            "color": color,
            "browserForegroundSeconds": browser_foreground_seconds,
            "attributedSeconds": attributed_seconds,
            "attributedWebsiteSeconds": attributed_seconds,
            "unclassifiedSeconds": unclassified_seconds,
            "domains": domains
        }));
    }

    Ok(breakdowns)
}

/// Deletes website duration tracking records for specific cycle dates or domains.
pub fn delete_website_duration_data(
    conn: &Connection,
    cycle_date: Option<&str>,
    domain: Option<&str>,
) -> Result<u64, String> {
    let total_deleted = match (cycle_date, domain) {
        (Some(cd), Some(d)) => {
            let n1 = conn.execute(
                "DELETE FROM daily_browser_domain_aggregates WHERE cycle_date = ?1 AND domain = ?2",
                params![cd, d],
            ).map_err(|e| e.to_string())? as u64;
            let n2 = conn.execute(
                "DELETE FROM website_sessions WHERE cycle_date = ?1 AND domain = ?2",
                params![cd, d],
            ).map_err(|e| e.to_string())? as u64;
            n1 + n2
        }
        (Some(cd), None) => {
            let n1 = conn.execute(
                "DELETE FROM daily_browser_domain_aggregates WHERE cycle_date = ?1",
                params![cd],
            ).map_err(|e| e.to_string())? as u64;
            let n2 = conn.execute(
                "DELETE FROM website_sessions WHERE cycle_date = ?1",
                params![cd],
            ).map_err(|e| e.to_string())? as u64;
            let _ = conn.execute("DELETE FROM website_duration_checkpoints WHERE cycle_date = ?1", params![cd]);
            n1 + n2
        }
        (None, Some(d)) => {
            let n1 = conn.execute(
                "DELETE FROM daily_browser_domain_aggregates WHERE domain = ?1",
                params![d],
            ).map_err(|e| e.to_string())? as u64;
            let n2 = conn.execute(
                "DELETE FROM website_sessions WHERE domain = ?1",
                params![d],
            ).map_err(|e| e.to_string())? as u64;
            n1 + n2
        }
        (None, None) => {
            let n1 = conn.execute("DELETE FROM daily_browser_domain_aggregates", []).map_err(|e| e.to_string())? as u64;
            let n2 = conn.execute("DELETE FROM website_sessions", []).map_err(|e| e.to_string())? as u64;
            let _ = conn.execute("DELETE FROM website_duration_checkpoints", []);
            n1 + n2
        }
    };
    Ok(total_deleted)
}


