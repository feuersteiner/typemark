//! JSON-RPC 2.0 messages with the Language Server Protocol's base protocol
//! framing: `Content-Length` headers, a blank line, then the JSON content.

use std::io::{self, BufRead, Read, Write};

use serde_json::{json, Value};

/// Invalid JSON was received.
pub(crate) const PARSE_ERROR: i64 = -32700;
/// The JSON is not a valid request object.
pub(crate) const INVALID_REQUEST: i64 = -32600;
/// The method does not exist.
pub(crate) const METHOD_NOT_FOUND: i64 = -32601;
/// Invalid method parameters.
pub(crate) const INVALID_PARAMS: i64 = -32602;
/// An internal error of the server.
pub(crate) const INTERNAL_ERROR: i64 = -32603;
/// A request arrived before `initialize`.
pub(crate) const SERVER_NOT_INITIALIZED: i64 = -32002;

/// The largest header line read; longer lines are a framing error.
const MAX_HEADER_LINE: u64 = 8 * 1024;
/// The largest message content accepted, in bytes.
const MAX_CONTENT: usize = 256 * 1024 * 1024;

fn framing_error(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message.to_string())
}

/// Reads the content of the next message. `Ok(None)` means the input ended
/// cleanly between messages. Header lines end with CRLF (LF alone is
/// accepted); only `Content-Length` is used. A missing or invalid length is
/// an error, because the stream cannot be resynchronised after it.
pub(crate) fn read(input: &mut impl BufRead) -> io::Result<Option<Vec<u8>>> {
    let mut length: Option<usize> = None;
    let mut first = true;
    loop {
        let mut line = Vec::new();
        input
            .by_ref()
            .take(MAX_HEADER_LINE)
            .read_until(b'\n', &mut line)?;
        if line.is_empty() {
            if first {
                return Ok(None);
            }
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "the input ended inside a message header",
            ));
        }
        first = false;
        if line.last() != Some(&b'\n') {
            if line.len() as u64 == MAX_HEADER_LINE {
                return Err(framing_error("a message header line is too long"));
            }
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "the input ended inside a message header",
            ));
        }
        line.pop();
        if line.last() == Some(&b'\r') {
            line.pop();
        }
        if line.is_empty() {
            break;
        }
        let text = std::str::from_utf8(&line)
            .map_err(|_| framing_error("a message header is not ASCII"))?;
        let Some((name, value)) = text.split_once(':') else {
            return Err(framing_error("a message header has no colon"));
        };
        if name.trim().eq_ignore_ascii_case("content-length") {
            let n: usize = value
                .trim()
                .parse()
                .map_err(|_| framing_error("invalid Content-Length"))?;
            if n > MAX_CONTENT {
                return Err(framing_error("a message is too large"));
            }
            length = Some(n);
        }
    }
    let length = length.ok_or_else(|| framing_error("a message has no Content-Length"))?;
    // The content is read as it arrives, so a header that claims more than
    // is sent never allocates the claimed size up front.
    let mut content = Vec::with_capacity(length.min(64 * 1024));
    input
        .by_ref()
        .take(length as u64)
        .read_to_end(&mut content)?;
    if content.len() < length {
        return Err(io::Error::new(
            io::ErrorKind::UnexpectedEof,
            "the input ended inside a message",
        ));
    }
    Ok(Some(content))
}

/// Writes one message with its header and flushes it.
pub(crate) fn write(output: &mut impl Write, message: &Value) -> io::Result<()> {
    let content = message.to_string();
    write!(output, "Content-Length: {}\r\n\r\n", content.len())?;
    output.write_all(content.as_bytes())?;
    output.flush()
}

/// A received message, classified.
#[derive(Debug, PartialEq)]
pub(crate) enum Incoming {
    /// A request, which gets exactly one response.
    Request {
        id: Value,
        method: String,
        params: Value,
    },
    /// A notification, which gets no response.
    Notification { method: String, params: Value },
    /// A response to a request of the server; the server sends none, so
    /// these are ignored.
    Response,
    /// Not a valid message: answered with this error, for `id` (or `null`
    /// when the id could not be read).
    Invalid {
        id: Value,
        code: i64,
        message: String,
    },
}

/// Classifies the content of a message.
pub(crate) fn classify(content: &[u8]) -> Incoming {
    let value: Value = match serde_json::from_slice(content) {
        Ok(v) => v,
        Err(e) => {
            return Incoming::Invalid {
                id: Value::Null,
                code: PARSE_ERROR,
                message: format!("invalid JSON: {e}"),
            }
        }
    };
    let Value::Object(mut object) = value else {
        return Incoming::Invalid {
            id: Value::Null,
            code: INVALID_REQUEST,
            message: "a message must be a JSON object".to_string(),
        };
    };
    let id = object.remove("id");
    // The protocol's ids are integers or strings.
    let valid_id = match &id {
        Some(Value::Number(n)) => n.is_i64() || n.is_u64(),
        Some(Value::String(_)) => true,
        _ => false,
    };
    let params = object.remove("params").unwrap_or(Value::Null);
    let invalid = |id: Option<Value>, message: &str| Incoming::Invalid {
        id: id.filter(|_| valid_id).unwrap_or(Value::Null),
        code: INVALID_REQUEST,
        message: message.to_string(),
    };
    if object.get("jsonrpc") != Some(&json!("2.0")) {
        return invalid(id, "\"jsonrpc\" must be \"2.0\"");
    }
    match object.remove("method") {
        Some(Value::String(method)) => match id {
            None => Incoming::Notification { method, params },
            Some(id) if valid_id => Incoming::Request { id, method, params },
            id => invalid(id, "a request id must be a number or a string"),
        },
        Some(_) => invalid(id, "\"method\" must be a string"),
        None if object.contains_key("result") || object.contains_key("error") => Incoming::Response,
        None => invalid(id, "a message needs a \"method\""),
    }
}

/// A successful response.
pub(crate) fn response(id: Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

/// An error response.
pub(crate) fn error(id: Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

/// A notification from the server.
pub(crate) fn notification(method: &str, params: Value) -> Value {
    json!({ "jsonrpc": "2.0", "method": method, "params": params })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read_all(bytes: &[u8]) -> Vec<io::Result<Option<Vec<u8>>>> {
        let mut input = bytes;
        let mut out = Vec::new();
        loop {
            let r = read(&mut input);
            let stop = !matches!(r, Ok(Some(_)));
            out.push(r);
            if stop {
                return out;
            }
        }
    }

    #[test]
    fn reads_framed_messages() {
        let r = read_all(b"Content-Length: 2\r\n\r\n{}content-length:  3 \nX-Other: y\n\n[1]");
        assert_eq!(r.len(), 3);
        assert_eq!(r[0].as_ref().unwrap().as_deref(), Some(&b"{}"[..]));
        assert_eq!(r[1].as_ref().unwrap().as_deref(), Some(&b"[1]"[..]));
        assert!(matches!(r[2], Ok(None)));
    }

    #[test]
    fn rejects_broken_framing() {
        for bytes in [
            &b"Content-Type: x\r\n\r\n{}"[..],
            b"Content-Length: x\r\n\r\n",
            b"Content-Length: 5\r\n\r\n{}",
            b"Content-Length: 2\r\n",
            b"no colon\r\n\r\n",
            b"Content-Length: 99999999999\r\n\r\n",
        ] {
            let r = read_all(bytes);
            assert!(r.last().unwrap().is_err(), "{bytes:?}");
        }
        let long = vec![b'a'; 10_000];
        assert!(read(&mut &long[..]).is_err());
        // Content longer than 256 MiB is a framing error.
        let too_long = format!("Content-Length: {}\r\n\r\n", 256 * 1024 * 1024 + 1);
        let error = read(&mut too_long.as_bytes()).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::InvalidData);
        // A large claimed length with a short body ends at the input's end.
        let claimed = b"Content-Length: 200000000\r\n\r\n{}";
        let error = read(&mut &claimed[..]).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::UnexpectedEof);
    }

    #[test]
    fn classifies() {
        assert!(matches!(
            classify(b"{"),
            Incoming::Invalid {
                code: PARSE_ERROR,
                ..
            }
        ));
        assert!(matches!(
            classify(b"[]"),
            Incoming::Invalid {
                code: INVALID_REQUEST,
                ..
            }
        ));
        assert_eq!(
            classify(br#"{"jsonrpc":"2.0","id":7,"method":"x"}"#),
            Incoming::Request {
                id: json!(7),
                method: "x".to_string(),
                params: Value::Null
            }
        );
        assert_eq!(
            classify(br#"{"jsonrpc":"2.0","method":"n","params":[1]}"#),
            Incoming::Notification {
                method: "n".to_string(),
                params: json!([1])
            }
        );
        assert_eq!(
            classify(br#"{"jsonrpc":"2.0","id":1,"result":null}"#),
            Incoming::Response
        );
        assert_eq!(
            classify(br#"{"jsonrpc":"2.0","id":"a","method":3}"#),
            Incoming::Invalid {
                id: json!("a"),
                code: INVALID_REQUEST,
                message: "\"method\" must be a string".to_string()
            }
        );
        assert!(matches!(
            classify(br#"{"jsonrpc":"2.0","id":1.5,"method":"x"}"#),
            Incoming::Invalid {
                id: Value::Null,
                code: INVALID_REQUEST,
                ..
            }
        ));
        assert!(matches!(
            classify(br#"{"jsonrpc":"2.0","id":-3,"method":"x"}"#),
            Incoming::Request { .. }
        ));
        assert!(matches!(
            classify(br#"{"jsonrpc":"2.0","id":{},"method":"x"}"#),
            Incoming::Invalid {
                id: Value::Null,
                ..
            }
        ));
        assert!(matches!(
            classify(br#"{"id":1,"method":"x"}"#),
            Incoming::Invalid { .. }
        ));
    }
}
