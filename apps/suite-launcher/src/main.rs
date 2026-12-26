#![cfg_attr(windows, windows_subsystem = "windows")]

mod products;
mod updates;

use products::{Product, Suite};
use serde::Serialize;
use std::process::{Command, Stdio};
use tauri::State;

#[derive(Serialize)]
struct Catalog {
    version: Option<&'static str>,
    product_version: Option<String>,
    products: Vec<products::Entry>,
    smoke: bool,
}

#[tauri::command]
fn catalog(suite: State<'_, Suite>) -> Catalog {
    Catalog {
        version: updates::VERSION,
        product_version: suite.product_version(),
        products: suite.entries(),
        smoke: suite.smoke,
    }
}

#[tauri::command]
fn launch(app: tauri::AppHandle, suite: State<'_, Suite>, product: Product) -> Result<(), String> {
    let mut command = suite.command(product)?;
    if !suite.smoke {
        command.spawn().map_err(|error| {
            format!(
                "Could not open {}. {error}. Extract the entire suite and check its permissions.",
                product.name()
            )
        })?;
        app.exit(0);
    }
    Ok(())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
enum Destination {
    Notes,
    Download,
}

#[tauri::command]
async fn visit(suite: State<'_, Suite>, destination: Destination) -> Result<(), String> {
    const RELEASE: &str = "https://github.com/kellertobias/tosklight/releases/latest";
    let url = match destination {
        Destination::Notes => RELEASE.into(),
        Destination::Download => format!("{RELEASE}/download/{}", suite.asset()),
    };
    #[cfg(windows)]
    let mut open = {
        let mut command = Command::new("rundll32.exe");
        command.arg("url.dll,FileProtocolHandler");
        command
    };
    #[cfg(not(windows))]
    let mut open = Command::new(if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    });
    open.arg(&url)
        .stdin(Stdio::null())
        .status()
        .ok()
        .filter(|status| status.success())
        .map(|_| ())
        .ok_or_else(|| format!("Could not open the browser. Visit {url}"))
}

#[tauri::command]
fn smoke_result(suite: State<'_, Suite>, error: Option<String>) {
    if suite.smoke {
        if let Some(error) = error {
            eprintln!("Launcher verification failed: {error}");
            std::process::exit(1);
        }
        println!("ToskLight Launcher ready");
        std::process::exit(0);
    }
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    if std::env::args_os().any(|arg| arg == "--launcher-version") {
        println!("{}", updates::VERSION.unwrap_or("local"));
        return Ok(());
    }
    let suite = Suite::current()?;
    if std::env::args_os().any(|arg| arg == "--verify") {
        println!("{}", serde_json::to_string(&suite.entries())?);
        return Ok(());
    }
    #[cfg(windows)]
    if tauri::webview_version().is_err() {
        return Err(
            "Install the Microsoft Edge WebView2 Runtime, then reopen the launcher.".into(),
        );
    }
    let smoke = suite.smoke;
    let mut context = tauri::generate_context!();
    if smoke {
        context.config_mut().app.windows[0].visible = false;
    }
    tauri::Builder::default()
        .manage(suite)
        .on_window_event(|_, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event
                && updates::INSTALLING.load(std::sync::atomic::Ordering::SeqCst)
            {
                api.prevent_close();
            }
        })
        .setup(move |_app| {
            if smoke {
                #[cfg(target_os = "macos")]
                _app.set_activation_policy(tauri::ActivationPolicy::Prohibited);

                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(30));
                    eprintln!("Launcher did not finish loading.");
                    std::process::exit(1);
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            catalog,
            updates::latest,
            updates::update_launcher,
            launch,
            visit,
            smoke_result
        ])
        .run(context)?;
    Ok(())
}

fn main() -> std::process::ExitCode {
    if let Err(error) = run() {
        eprintln!("ToskLight Launcher: {error}");
        #[cfg(windows)]
        if std::env::args_os().len() == 1 {
            rfd::MessageDialog::new()
                .set_title("ToskLight Launcher")
                .set_description(error.to_string())
                .set_level(rfd::MessageLevel::Error)
                .show();
        }
        return std::process::ExitCode::FAILURE;
    }
    std::process::ExitCode::SUCCESS
}
