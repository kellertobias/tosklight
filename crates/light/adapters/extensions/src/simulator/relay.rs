use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use light_extensions_contract::{
    Configure, ControlInput, ControlInputEvent, DRAFT_PROTOCOL_V1, ExtensionCapability,
    ExtensionHello, FeedbackDelta, FeedbackSnapshot, Frame, FrameDecoder, HealthReport,
    HealthStatus, Message, encode_frame, validate_control_input,
};
use serde::Deserialize;

use super::DEFAULT_RELAY_ADDRESS;

const RELAY_ADDRESS_ENV: &str = "TOSKLIGHT_HARDWARE_SIMULATOR_RELAY_ADDR";
const RELAY_ADDRESS_SETTING: &str = "relay_address";
const MAX_RELAY_LINE_BYTES: usize = 64 * 1024;

pub fn run() -> Result<(), String> {
    let input = std::io::stdin();
    let mut output = std::io::stdout().lock();
    let mut input = WireReader::new(input);

    let host_hello = match input.next_message()? {
        Message::HostHello(hello) => hello,
        other => return Err(format!("expected host hello, received {other:?}")),
    };
    if !host_hello.supported_versions.contains(&DRAFT_PROTOCOL_V1) {
        return Err("host does not offer native extension protocol v1".into());
    }

    let token = required_environment("TOSKLIGHT_EXTENSION_CHANNEL_CREDENTIAL")?;
    let extension_hello = ExtensionHello {
        extension_id: required_environment("TOSKLIGHT_EXTENSION_ID")?,
        extension_instance_id: required_environment("TOSKLIGHT_EXTENSION_INSTANCE_ID")?,
        extension_version: env!("CARGO_PKG_VERSION").into(),
        package_digest: required_environment("TOSKLIGHT_EXTENSION_PACKAGE_DIGEST")?,
        selected_version: DRAFT_PROTOCOL_V1,
        capabilities: BTreeSet::from([ExtensionCapability::ControlSurface]),
        channel_response: crate::channel_response(&token, &host_hello.channel_challenge),
    };
    send(&mut output, 0, Message::ExtensionHello(extension_hello))?;

    let configure = match input.next_message()? {
        Message::Configure(configure) => configure,
        other => return Err(format!("expected configure, received {other:?}")),
    };
    validate_configuration(&configure)?;
    let relay_address = relay_address(&configure)?;
    let listener = TcpListener::bind(relay_address)
        .map_err(|error| format!("cannot bind simulator relay {relay_address}: {error}"))?;
    listener
        .set_nonblocking(true)
        .map_err(|error| format!("cannot configure simulator relay: {error}"))?;

    let initial_snapshot = configure
        .feedback
        .clone()
        .ok_or("missing simulator feedback")?;
    let (relay_inputs_tx, relay_inputs_rx) = mpsc::sync_channel(256);
    let relay = Relay::start(listener, relay_inputs_tx, &initial_snapshot)?;
    eprintln!("hardware simulator relay listening on {}", relay.address());

    send(
        &mut output,
        1,
        Message::Health(HealthReport {
            status: HealthStatus::Ready,
            detail: Some(format!("simulator relay listening on {}", relay.address())),
            counters: BTreeMap::new(),
        }),
    )?;

    let (host_tx, host_rx) = mpsc::channel();
    std::thread::Builder::new()
        .spawn(move || {
            loop {
                let result = input.next_message();
                let stopped = result.is_err();
                if host_tx.send(result).is_err() || stopped {
                    break;
                }
            }
        })
        .map_err(io_error)?;

    let mut frame_sequence = 2_u64;
    let mut input_id = 1_u64;
    loop {
        while let Ok(relay_input) = relay_inputs_rx.try_recv() {
            let event = ControlInputEvent {
                input_id,
                occurred_at_micros: relay_input
                    .occurred_at_micros
                    .unwrap_or_else(current_time_micros),
                control: relay_input.control,
            };
            if let Err(error) = validate_control_input(&event, &configure.control_bindings) {
                relay.broadcast_error(&error.to_string());
                continue;
            }
            send(&mut output, frame_sequence, Message::ControlInput(event))?;
            frame_sequence = frame_sequence
                .checked_add(1)
                .ok_or_else(|| "outbound frame sequence overflow".to_string())?;
            input_id = input_id
                .checked_add(1)
                .ok_or_else(|| "control input sequence overflow".to_string())?;
        }

        match host_rx.recv_timeout(Duration::from_millis(10)) {
            Ok(Ok(Message::FeedbackSnapshot(snapshot))) => relay.broadcast_snapshot(&snapshot),
            Ok(Ok(Message::FeedbackDelta(delta))) => relay.broadcast_delta(&delta),
            Ok(Ok(Message::Shutdown(_))) => return Ok(()),
            Ok(Ok(Message::ProtocolError(error))) => {
                return Err(format!("host reported protocol error: {}", error.detail));
            }
            Ok(Ok(other)) => return Err(format!("unexpected host message: {other:?}")),
            Ok(Err(error)) => return Err(error),
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                return Err("host channel reader stopped".into());
            }
        }
    }
}

fn validate_configuration(configure: &Configure) -> Result<(), String> {
    if !configure
        .enabled_capabilities
        .contains(&ExtensionCapability::ControlSurface)
    {
        return Err("configuration does not enable control_surface".into());
    }
    if configure.feedback.is_none() {
        return Err("configuration has no initial feedback snapshot".into());
    }
    Ok(())
}

fn relay_address(configure: &Configure) -> Result<SocketAddr, String> {
    let configured = std::env::var(RELAY_ADDRESS_ENV).ok().or_else(|| {
        configure
            .settings
            .get(RELAY_ADDRESS_SETTING)
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned)
    });
    let address = configured.as_deref().unwrap_or(DEFAULT_RELAY_ADDRESS);
    let address: SocketAddr = address
        .parse()
        .map_err(|error| format!("invalid simulator relay address `{address}`: {error}"))?;
    if !address.ip().is_loopback() {
        return Err(format!(
            "simulator relay address `{address}` is not a loopback address"
        ));
    }
    Ok(address)
}

fn current_time_micros() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_micros()
        .try_into()
        .unwrap_or(u64::MAX)
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
enum RelayInput {
    ControlInput {
        control: ControlInput,
        #[serde(default)]
        occurred_at_micros: Option<u64>,
    },
}

impl RelayInput {
    fn into_parts(self) -> RelayControlInput {
        match self {
            Self::ControlInput {
                control,
                occurred_at_micros,
            } => RelayControlInput {
                control,
                occurred_at_micros,
            },
        }
    }
}

struct RelayControlInput {
    control: ControlInput,
    occurred_at_micros: Option<u64>,
}

struct Relay {
    address: SocketAddr,
    clients: Arc<Mutex<Vec<TcpStream>>>,
    latest_snapshot: Arc<Mutex<String>>,
    stop: Arc<AtomicBool>,
}

impl Relay {
    fn start(
        listener: TcpListener,
        input_tx: mpsc::SyncSender<RelayControlInput>,
        initial_snapshot: &FeedbackSnapshot,
    ) -> Result<Self, String> {
        let address = listener.local_addr().map_err(io_error)?;
        let clients = Arc::new(Mutex::new(Vec::new()));
        let latest_snapshot = Arc::new(Mutex::new(relay_message(
            "feedback_snapshot",
            initial_snapshot,
        )));
        let stop = Arc::new(AtomicBool::new(false));
        let accept_clients = Arc::clone(&clients);
        let accept_snapshot = Arc::clone(&latest_snapshot);
        let accept_stop = Arc::clone(&stop);
        std::thread::Builder::new()
            .spawn(move || {
                accept_loop(
                    listener,
                    input_tx,
                    accept_clients,
                    accept_snapshot,
                    accept_stop,
                );
            })
            .map_err(io_error)?;
        Ok(Self {
            address,
            clients,
            latest_snapshot,
            stop,
        })
    }

    fn address(&self) -> SocketAddr {
        self.address
    }

    fn broadcast_snapshot(&self, snapshot: &FeedbackSnapshot) {
        let message = relay_message("feedback_snapshot", snapshot);
        *self
            .latest_snapshot
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = message.clone();
        broadcast(&self.clients, &message);
    }

    fn broadcast_delta(&self, delta: &FeedbackDelta) {
        broadcast(&self.clients, &relay_message("feedback_delta", delta));
    }

    fn broadcast_error(&self, detail: &str) {
        broadcast(
            &self.clients,
            &serde_json::json!({ "type": "error", "detail": detail }).to_string(),
        );
    }
}

impl Drop for Relay {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
    }
}

fn accept_loop(
    listener: TcpListener,
    input_tx: mpsc::SyncSender<RelayControlInput>,
    clients: Arc<Mutex<Vec<TcpStream>>>,
    latest_snapshot: Arc<Mutex<String>>,
    stop: Arc<AtomicBool>,
) {
    while !stop.load(Ordering::Acquire) {
        match listener.accept() {
            Ok((mut stream, _)) => {
                if let Err(error) = stream
                    .set_nonblocking(false)
                    .and_then(|_| stream.set_write_timeout(Some(Duration::from_millis(250))))
                {
                    eprintln!("hardware simulator relay client setup failed: {error}");
                    continue;
                }
                let snapshot = latest_snapshot
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .clone();
                if write_lines(&mut stream, &[r#"{"type":"ready"}"#.to_string(), snapshot]).is_err()
                {
                    continue;
                }
                let Ok(reader) = stream.try_clone() else {
                    continue;
                };
                let client_tx = input_tx.clone();
                if let Err(error) =
                    std::thread::Builder::new().spawn(move || read_relay_client(reader, client_tx))
                {
                    eprintln!("hardware simulator relay reader failed: {error}");
                    continue;
                }
                clients
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .push(stream);
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(10));
            }
            Err(error) => {
                eprintln!("hardware simulator relay accept failed: {error}");
                std::thread::sleep(Duration::from_millis(50));
            }
        }
    }
}

fn read_relay_client(stream: TcpStream, input_tx: mpsc::SyncSender<RelayControlInput>) {
    let mut held = BTreeSet::new();
    read_client_inputs(&stream, &input_tx, &mut held);
    // A disconnected wing cannot send releases. Cancel deferred gestures
    // before releasing them so disconnect never becomes a tap.
    let send = |control_id, pressed| {
        input_tx.send(RelayControlInput {
            control: ControlInput::Button {
                control_id,
                pressed,
            },
            occurred_at_micros: None,
        })
    };
    for control_id in held {
        if matches!(
            control_id.as_str(),
            "programmer-preload" | "programmer-record" | "programmer-group"
        ) {
            for pressed in [true, false] {
                let _ = send(format!("{control_id}-cancel"), pressed);
            }
        }
        let _ = send(control_id, false);
    }
}

fn read_client_inputs(
    mut stream: &TcpStream,
    input_tx: &mpsc::SyncSender<RelayControlInput>,
    held: &mut BTreeSet<String>,
) {
    let mut pending = Vec::new();
    let mut chunk = [0_u8; 4096];
    loop {
        let count = match stream.read(&mut chunk) {
            Ok(0) => return,
            Ok(count) => count,
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => return,
        };
        pending.extend_from_slice(&chunk[..count]);
        if pending.len() > MAX_RELAY_LINE_BYTES && !pending.contains(&b'\n') {
            let _ = write_lines(
                &mut stream,
                &[serde_json::json!({
                    "type": "error",
                    "detail": format!("relay line exceeds {MAX_RELAY_LINE_BYTES} bytes")
                })
                .to_string()],
            );
            return;
        }
        while let Some(newline) = pending.iter().position(|byte| *byte == b'\n') {
            let mut line: Vec<u8> = pending.drain(..=newline).collect();
            line.pop();
            if line.last() == Some(&b'\r') {
                line.pop();
            }
            if line.is_empty() {
                continue;
            }
            if line.len() > MAX_RELAY_LINE_BYTES {
                return;
            }
            match serde_json::from_slice::<RelayInput>(&line) {
                Ok(input) => {
                    let input = input.into_parts();
                    if let ControlInput::Button {
                        control_id,
                        pressed,
                    } = &input.control
                    {
                        if *pressed {
                            if !held.insert(control_id.clone()) {
                                continue;
                            }
                        } else if !held.remove(control_id) {
                            continue;
                        }
                    }
                    if input_tx.send(input).is_err() {
                        return;
                    }
                }
                Err(error) => {
                    let _ = write_lines(
                        &mut stream,
                        &[serde_json::json!({
                            "type": "error",
                            "detail": format!("invalid control_input: {error}")
                        })
                        .to_string()],
                    );
                }
            }
        }
    }
}

fn relay_message<T: serde::Serialize>(kind: &str, body: &T) -> String {
    serde_json::json!({ "type": kind, "body": body }).to_string()
}

fn broadcast(clients: &Mutex<Vec<TcpStream>>, message: &str) {
    clients
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .retain_mut(|stream| write_lines(stream, &[message.to_owned()]).is_ok());
}

fn write_lines(stream: &mut impl Write, lines: &[String]) -> std::io::Result<()> {
    for line in lines {
        stream.write_all(line.as_bytes())?;
        stream.write_all(b"\n")?;
    }
    stream.flush()
}

fn send(output: &mut impl Write, sequence: u64, message: Message) -> Result<(), String> {
    let bytes = encode_frame(&Frame::v1(sequence, message)).map_err(|error| error.to_string())?;
    output.write_all(&bytes).map_err(io_error)?;
    output.flush().map_err(io_error)
}

struct WireReader<R> {
    input: R,
    decoder: FrameDecoder,
    pending: VecDeque<Frame>,
}

impl<R: Read> WireReader<R> {
    fn new(input: R) -> Self {
        Self {
            input,
            decoder: FrameDecoder::new(0),
            pending: VecDeque::new(),
        }
    }

    fn next_message(&mut self) -> Result<Message, String> {
        let mut bytes = [0_u8; 8 * 1024];
        loop {
            if let Some(frame) = self.pending.pop_front() {
                return Ok(frame.message);
            }
            let count = self.input.read(&mut bytes).map_err(io_error)?;
            if count == 0 {
                return Err("host channel closed".into());
            }
            self.pending.extend(
                self.decoder
                    .push(&bytes[..count])
                    .map_err(|error| error.to_string())?,
            );
        }
    }
}

fn required_environment(name: &str) -> Result<String, String> {
    std::env::var(name).map_err(|_| format!("missing {name}"))
}

fn io_error(error: std::io::Error) -> String {
    error.to_string()
}
