use serde_json::Value;
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{Shutdown, TcpStream, ToSocketAddrs},
    sync::Mutex,
    time::Duration,
};

#[derive(Default)]
pub(crate) struct SimulatorState(Mutex<Option<TcpStream>>);

#[tauri::command]
pub(crate) fn connect_native_simulator(
    state: tauri::State<SimulatorState>,
    host: String,
    port: u16,
    channel: tauri::ipc::Channel<Value>,
) -> Result<(), String> {
    disconnect_native_simulator(state.clone())?;
    let address = (host.as_str(), port)
        .to_socket_addrs()
        .map_err(|error| error.to_string())?
        .next()
        .ok_or("native simulator relay address did not resolve")?;
    if !address.ip().is_loopback() {
        return Err("native simulator relay must use a loopback address".into());
    }
    let stream = TcpStream::connect_timeout(&address, Duration::from_secs(2))
        .map_err(|error| error.to_string())?;
    stream
        .set_write_timeout(Some(Duration::from_secs(2)))
        .map_err(|error| error.to_string())?;
    stream
        .set_read_timeout(Some(Duration::from_secs(2)))
        .map_err(|error| error.to_string())?;
    let mut reader = BufReader::new(stream.try_clone().map_err(|error| error.to_string())?);
    let mut greeting = String::new();
    reader
        .by_ref()
        .take(4096)
        .read_line(&mut greeting)
        .map_err(|error| format!("native simulator relay did not answer: {error}"))?;
    let greeting: Value = serde_json::from_str(&greeting)
        .map_err(|error| format!("native simulator relay returned invalid JSON: {error}"))?;
    if greeting.get("type").and_then(Value::as_str) != Some("ready") {
        return Err("native simulator relay did not identify itself".into());
    }
    reader
        .get_ref()
        .set_read_timeout(None)
        .map_err(|error| error.to_string())?;
    *state
        .0
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(stream);
    // A channel belongs to this connection only. A late frame cannot reach a
    // newly opened transport. Bound each line even for a malformed relay.
    std::thread::Builder::new()
        .name("simulator-feedback".into())
        .spawn(move || read_feedback(reader, channel))
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn read_feedback(mut reader: BufReader<TcpStream>, channel: tauri::ipc::Channel<Value>) {
    let mut line = String::new();
    loop {
        line.clear();
        match reader.by_ref().take(2 * 1024 * 1024).read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) if !line.ends_with('\n') => break,
            Ok(_) => {
                let frame = serde_json::from_str::<Value>(&line).ok().filter(|frame| {
                    match frame.get("type").and_then(Value::as_str) {
                        Some("feedback_snapshot") => frame["body"]["controls"].is_object(),
                        Some("feedback_delta") => frame["body"]["changes"].is_array(),
                        Some("error") => frame["detail"].is_string(),
                        _ => false
                    }
                }).unwrap_or_else(|| serde_json::json!({"type":"error","detail":"Invalid simulator feedback."}));
                if channel.send(frame).is_err() {
                    let _ = reader.get_ref().shutdown(Shutdown::Both);
                    return;
                }
            }
        }
    }
    let _ = channel.send(
        serde_json::json!({"type":"disconnected","detail":"Simulator disconnected. Reconnecting…"}),
    );
}

#[tauri::command]
pub(crate) fn send_native_simulator_control(
    state: tauri::State<SimulatorState>,
    controls: Vec<Value>,
) -> Result<(), String> {
    let mut guard = state
        .0
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let stream = guard
        .as_mut()
        .ok_or("connect to the native simulator extension first")?;
    for control in controls {
        let message = serde_json::json!({ "type": "control_input", "control": control });
        serde_json::to_writer(&mut *stream, &message).map_err(|error| error.to_string())?;
        stream.write_all(b"\n").map_err(|error| error.to_string())?;
    }
    stream.flush().map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn disconnect_native_simulator(
    state: tauri::State<SimulatorState>,
) -> Result<(), String> {
    if let Some(stream) = state
        .0
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .take()
    {
        let _ = stream.shutdown(Shutdown::Both);
    }
    Ok(())
}
