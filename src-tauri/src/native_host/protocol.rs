use serde_json::Value;
use std::io::{Read, Write};

/// Maximum allowable message size in bytes (64 KB).
/// Enforces security requirement ACC-07: prevents memory exhaustion attacks from malicious framed input.
pub const MAX_MESSAGE_SIZE: usize = 64 * 1024;

#[derive(Debug)]
pub enum HostError {
    Io(String),
    EmptyFrame,
    FrameTooLarge(usize),
    InvalidJson(String),
    UnauthorizedOrigin(String),
    DatabaseNotFound(String),
    DatabaseError(String),
    Validation(String),
}

impl std::fmt::Display for HostError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            HostError::Io(msg) => write!(f, "I/O error: {}", msg),
            HostError::EmptyFrame => write!(f, "Empty message frame received"),
            HostError::FrameTooLarge(size) => write!(
                f,
                "Message frame of {} bytes exceeds maximum limit of {} bytes",
                size, MAX_MESSAGE_SIZE
            ),
            HostError::InvalidJson(msg) => write!(f, "Invalid JSON payload: {}", msg),
            HostError::UnauthorizedOrigin(msg) => write!(f, "Unauthorized caller origin: {}", msg),
            HostError::DatabaseNotFound(msg) => write!(f, "Database file not found: {}", msg),
            HostError::DatabaseError(msg) => write!(f, "Database error: {}", msg),
            HostError::Validation(msg) => write!(f, "Validation error: {}", msg),
        }
    }
}

impl std::error::Error for HostError {}

/// Reads a length-prefixed message frame from an input stream according to the
/// Chromium/Mozilla Native Messaging standard (32-bit native/little-endian byte order prefix).
///
/// Returns:
/// - `Ok(Some(value))` when a valid framed JSON message is received.
/// - `Ok(None)` when end-of-file (clean disconnection) is encountered at the 0th byte of the header.
/// - `Err(HostError)` if the frame is oversized (>64KB), incomplete, or unparseable.
pub fn read_framed_message<R: Read>(reader: &mut R) -> Result<Option<Value>, HostError> {
    let mut len_bytes = [0u8; 4];
    let mut total_read = 0;

    while total_read < 4 {
        match reader.read(&mut len_bytes[total_read..]) {
            Ok(0) => {
                if total_read == 0 {
                    return Ok(None);
                } else {
                    return Err(HostError::Io(format!(
                        "Incomplete length header: read only {} of 4 bytes before stream EOF",
                        total_read
                    )));
                }
            }
            Ok(n) => total_read += n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(HostError::Io(format!("Failed to read length prefix: {}", e))),
        }
    }

    let length = u32::from_ne_bytes(len_bytes) as usize;
    if length == 0 {
        return Err(HostError::EmptyFrame);
    }
    if length > MAX_MESSAGE_SIZE {
        return Err(HostError::FrameTooLarge(length));
    }

    let mut buf = vec![0u8; length];
    reader
        .read_exact(&mut buf)
        .map_err(|e| HostError::Io(format!("Failed to read message body (expected {} bytes): {}", length, e)))?;

    let value: Value = serde_json::from_slice(&buf)
        .map_err(|e| HostError::InvalidJson(format!("JSON parse error: {}", e)))?;

    Ok(Some(value))
}

/// Writes a length-prefixed message frame to an output stream according to the
/// Chromium/Mozilla Native Messaging standard (32-bit native/little-endian byte order prefix).
pub fn write_framed_message<W: Write>(writer: &mut W, response: &Value) -> Result<(), HostError> {
    let payload = serde_json::to_vec(response)
        .map_err(|e| HostError::InvalidJson(format!("JSON serialization error: {}", e)))?;

    if payload.len() > MAX_MESSAGE_SIZE {
        return Err(HostError::FrameTooLarge(payload.len()));
    }

    let len_bytes = (payload.len() as u32).to_ne_bytes();
    writer
        .write_all(&len_bytes)
        .map_err(|e| HostError::Io(format!("Failed to write length header: {}", e)))?;
    writer
        .write_all(&payload)
        .map_err(|e| HostError::Io(format!("Failed to write message payload: {}", e)))?;
    writer
        .flush()
        .map_err(|e| HostError::Io(format!("Failed to flush stream: {}", e)))?;

    Ok(())
}
