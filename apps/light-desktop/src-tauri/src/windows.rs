use serde::Serialize;
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::{LogicalPosition, LogicalSize, Manager};

#[cfg(any(target_os = "macos", test))]
mod child_viewport;

#[tauri::command]
pub(crate) fn current_window_fullscreen(window: tauri::Window) -> Result<bool, String> {
    window.is_fullscreen().map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn set_current_window_fullscreen(
    window: tauri::Window,
    fullscreen: bool,
) -> Result<(), String> {
    // A second queued borderless entry can clear AppKit's FullScreen style while the
    // previous transition is still active. Tao already records the requested state.
    #[cfg(target_os = "macos")]
    if window.is_fullscreen().map_err(|error| error.to_string())? == fullscreen {
        return Ok(());
    }

    // Fullscreen already uses the monitor's outer bounds. A second set_size
    // treats them as a client size on Windows and adds the native menu height,
    // pushing the last keypad row below the monitor.
    window
        .set_fullscreen(fullscreen)
        .map_err(|error| error.to_string())
}

#[derive(Serialize)]
pub(crate) struct ConsoleDisplay {
    id: String,
    name: String,
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct WindowBounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

fn monitor_id(monitor: &tauri::window::Monitor) -> String {
    let position = monitor.position();
    let size = monitor.size();
    format!(
        "{}|{},{}|{}x{}",
        monitor.name().map(String::as_str).unwrap_or("Display"),
        position.x,
        position.y,
        size.width,
        size.height
    )
}

fn window_bounds(value: &serde_json::Value) -> Option<WindowBounds> {
    Some(WindowBounds {
        x: value.get("x")?.as_f64()?,
        y: value.get("y")?.as_f64()?,
        width: value.get("width")?.as_f64()?.max(640.0),
        height: value.get("height")?.as_f64()?.max(480.0),
    })
}

// Older Windows builds saved an outer frame as the next client size.
// Repair oversized saved frames when reopening, without restricting a live drag.
#[cfg(any(windows, test))]
fn fit_saved_window(saved: WindowBounds, area: WindowBounds) -> WindowBounds {
    if saved.width <= area.width && saved.height <= area.height {
        return saved;
    }
    let width = saved.width.min(1200.0).min(area.width);
    let height = saved.height.min(800.0).min(area.height);
    WindowBounds {
        x: area.x + (area.width - width) / 2.0,
        y: area.y + (area.height - height) / 2.0,
        width,
        height,
    }
}

#[derive(Debug, PartialEq)]
struct WindowUpdate {
    apply_placement: bool,
    fullscreen: Option<bool>,
}

/// Metadata/attachment reconciliation must be inert for an already-fullscreen window.
/// On exit, let AppKit restore its saved window frame before any later placement update.
fn window_update(current_fullscreen: bool, requested_fullscreen: bool) -> WindowUpdate {
    WindowUpdate {
        apply_placement: !current_fullscreen,
        fullscreen: (current_fullscreen != requested_fullscreen).then_some(requested_fullscreen),
    }
}

/// Where a screen window finds the desk it joins; read by the web interface of that window.
const SCREEN_ATTACHMENT_KEY: &str = "light.screen-attachment";

/// A script that hands a screen window the desk server and session of the window that opened it.
///
/// A screen window is a second webview of this application with its own, initially empty session
/// storage. Without this it would look for a server and a session of its own and could end up on
/// a different server, or with no session at all, instead of joining the open desk.
///
/// `keep_existing` is for the script that runs on every page load: a reload must not bring back
/// the attachment the window was created with once the desk has handed over a newer one.
fn attachment_script(attachment: &serde_json::Value, keep_existing: bool) -> Option<String> {
    let valid = attachment
        .get("server_url")
        .and_then(serde_json::Value::as_str)
        .is_some_and(|url| url.starts_with("http://") || url.starts_with("https://"))
        && attachment
            .get("session")
            .and_then(|session| session.get("token"))
            .is_some_and(serde_json::Value::is_string);
    if !valid {
        return None;
    }
    let key = serde_json::to_string(SCREEN_ATTACHMENT_KEY).ok()?;
    let value = serde_json::to_string(&serde_json::to_string(attachment).ok()?).ok()?;
    let guard = if keep_existing {
        "sessionStorage.getItem(k)===null"
    } else {
        "true"
    };
    Some(format!(
        "(()=>{{try{{const k={key};if({guard})sessionStorage.setItem(k,{value})}}catch(_){{}}}})();"
    ))
}

#[tauri::command]
pub(crate) fn list_console_displays(app: tauri::AppHandle) -> Result<Vec<ConsoleDisplay>, String> {
    app.available_monitors()
        .map_err(|error| error.to_string())
        .map(|items| {
            items
                .into_iter()
                .map(|monitor| ConsoleDisplay {
                    id: monitor_id(&monitor),
                    name: monitor.name().cloned().unwrap_or_else(|| "Display".into()),
                })
                .collect()
        })
}

#[tauri::command]
pub(crate) fn close_console_screen(app: tauri::AppHandle, screen_id: String) -> Result<(), String> {
    if let Some(window) = app.get_window(&format!("screen-{screen_id}")) {
        window.close().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn hide_console_screen(app: tauri::AppHandle, screen_id: String) -> Result<(), String> {
    if let Some(window) = app.get_window(&format!("screen-{screen_id}")) {
        window.hide().map_err(|error| error.to_string())?;
    }
    Ok(())
}

// WebView2 needs the Windows UI thread to process callbacks while add_child waits.
// A synchronous Tauri command runs on that same thread and can deadlock here.
#[tauri::command]
pub(crate) async fn open_console_screen(
    app: tauri::AppHandle,
    screen_id: String,
    title: String,
    display_id: Option<String>,
    bounds: Option<serde_json::Value>,
    fullscreen: bool,
    attachment: Option<serde_json::Value>,
) -> Result<(), String> {
    let label = format!("screen-{screen_id}");
    if let Some(window) = app.get_window(&label) {
        // The desk reconnected or changed server: hand the open screen the current attachment.
        if let (Some(webview), Some(script)) = (
            app.get_webview(&label),
            attachment
                .as_ref()
                .and_then(|value| attachment_script(value, false)),
        ) {
            webview.eval(script).map_err(|error| error.to_string())?;
        }
        window
            .set_title(&title)
            .map_err(|error| error.to_string())?;
        let update = window_update(
            window.is_fullscreen().map_err(|error| error.to_string())?,
            fullscreen,
        );
        // Fullscreen bounds are persisted by the screen itself. Applying them as new
        // windowed placement must not exit and re-enter fullscreen on every resize save.
        if update.apply_placement {
            if let Some(value) = bounds {
                if let Some(bounds) = window_bounds(&value) {
                    // A geometry save comes straight back through reconciliation.
                    // Do not call set_size on its own resize event: Windows can
                    // add a menu height even when the requested size is unchanged.
                    let scale = window.scale_factor().map_err(|error| error.to_string())?;
                    let position = LogicalPosition::new(bounds.x, bounds.y);
                    let size = LogicalSize::new(bounds.width, bounds.height);
                    if window.outer_position().map_err(|error| error.to_string())?
                        != position.to_physical::<i32>(scale)
                    {
                        window
                            .set_position(position)
                            .map_err(|error| error.to_string())?;
                    }
                    if window.inner_size().map_err(|error| error.to_string())?
                        != size.to_physical::<u32>(scale)
                    {
                        window.set_size(size).map_err(|error| error.to_string())?;
                    }
                }
            } else if let Some(monitor) = app
                .available_monitors()
                .map_err(|error| error.to_string())?
                .iter()
                .find(|monitor| {
                    display_id
                        .as_ref()
                        .is_some_and(|id| monitor_id(monitor) == *id)
                })
            {
                let position = monitor.position();
                window
                    .set_position(LogicalPosition::new(
                        f64::from(position.x) + 20.0,
                        f64::from(position.y) + 20.0,
                    ))
                    .map_err(|error| error.to_string())?;
            }
        }
        if let Some(fullscreen) = update.fullscreen {
            window
                .set_fullscreen(fullscreen)
                .map_err(|error| error.to_string())?;
        }
        if !window.is_visible().map_err(|error| error.to_string())? {
            window.show().map_err(|error| error.to_string())?;
        }
        #[cfg(target_os = "macos")]
        if let Some(webview) = app.get_webview(&label) {
            child_viewport::fit(&window, &webview).map_err(|error| error.to_string())?;
        }
        return Ok(());
    }
    let monitors = app
        .available_monitors()
        .map_err(|error| error.to_string())?;
    let monitor = display_id
        .as_ref()
        .and_then(|id| monitors.iter().find(|monitor| monitor_id(monitor) == *id));
    if display_id.is_some() && monitor.is_none() {
        return Ok(());
    }
    let mut builder = tauri::window::WindowBuilder::new(&app, &label)
        .title(title)
        .visible(!cfg!(target_os = "windows"))
        .inner_size(1200.0, 800.0)
        .resizable(true)
        .background_color(tauri::window::Color(0x07, 0x09, 0x0c, 0xff))
        .decorations(false);
    if let Some(value) = bounds {
        if let Some(bounds) = window_bounds(&value) {
            #[cfg(windows)]
            let bounds = monitor.filter(|_| !fullscreen).map_or(bounds, |monitor| {
                let area = monitor.work_area();
                let scale = monitor.scale_factor();
                fit_saved_window(
                    bounds,
                    WindowBounds {
                        x: f64::from(area.position.x) / scale,
                        y: f64::from(area.position.y) / scale,
                        width: f64::from(area.size.width) / scale,
                        height: f64::from(area.size.height) / scale,
                    },
                )
            });
            builder = builder
                .position(bounds.x, bounds.y)
                .inner_size(bounds.width, bounds.height);
        }
    } else if let Some(monitor) = monitor {
        let position = monitor.position();
        builder = builder.position(f64::from(position.x) + 20.0, f64::from(position.y) + 20.0);
    }
    let window = builder.build().map_err(|error| error.to_string())?;
    let result =
        attach_screen_webview(&window, &label, &screen_id, attachment.as_ref(), fullscreen);
    finish_new_screen(result, || window.destroy())
}

// A failed child must not leave a blank native window that subsequent opens
// mistake for a screen. Destroy bypasses the normal operator close handler.
fn finish_new_screen(
    result: Result<(), String>,
    destroy: impl FnOnce() -> tauri::Result<()>,
) -> Result<(), String> {
    result.map_err(|error| match destroy() {
        Ok(()) => error,
        Err(cleanup) => format!("{error} (could not remove incomplete screen: {cleanup})"),
    })
}

fn attach_screen_webview(
    window: &tauri::Window,
    label: &str,
    screen_id: &str,
    attachment: Option<&serde_json::Value>,
    fullscreen: bool,
) -> Result<(), String> {
    // Attach the child before native fullscreen begins its asynchronous content resize.
    let size = window.inner_size().map_err(|error| error.to_string())?;
    let scale = window.scale_factor().map_err(|error| error.to_string())?;
    let logical = size.to_logical::<f64>(scale);
    let mut webview_builder = crate::portable::place_webview(
        tauri::webview::WebviewBuilder::new(
            label,
            tauri::WebviewUrl::App(format!("index.html?screen={screen_id}").into()),
        )
        .transparent(true)
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .auto_resize(),
    );
    if let Some(script) = attachment.and_then(|value| attachment_script(value, true)) {
        webview_builder = webview_builder.initialization_script(script);
    }
    let webview = window
        .add_child(
            webview_builder,
            LogicalPosition::new(0.0, 0.0),
            LogicalSize::new(logical.width, logical.height),
        )
        .map_err(|error| error.to_string())?;
    #[cfg(target_os = "macos")]
    child_viewport::install(window, &webview).map_err(|error| error.to_string())?;
    window
        .set_fullscreen(fullscreen)
        .map_err(|error| error.to_string())?;
    #[cfg(target_os = "macos")]
    let _ = webview.with_webview(|webview| {
        viz_surface::raise_view_above_siblings(webview.inner());
    });
    #[cfg(not(target_os = "macos"))]
    let _ = webview;
    #[cfg(target_os = "windows")]
    window.show().map_err(|error| error.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{WindowBounds, WindowUpdate, attachment_script, window_bounds, window_update};
    use serde_json::json;

    #[test]
    fn oversized_saved_window_is_recovered_once_on_the_selected_display() {
        let area = WindowBounds {
            x: -1365.0,
            y: 0.0,
            width: 1365.0,
            height: 820.0,
        };
        let saved = WindowBounds {
            x: -1200.0,
            y: 46.0,
            width: 2469.0,
            height: 1081.0,
        };
        let fitted = super::fit_saved_window(saved, area);
        assert_eq!(
            fitted,
            WindowBounds {
                x: -1282.5,
                y: 10.0,
                width: 1200.0,
                height: 800.0
            }
        );
        assert_eq!(super::fit_saved_window(fitted, area), fitted);
    }

    #[test]
    fn opening_an_optional_screen_requires_an_async_command() {
        fn require_async<F: Future<Output = Result<(), String>> + Send>(
            _: impl FnOnce(tauri::AppHandle) -> F,
        ) {
        }
        require_async(|app| {
            super::open_console_screen(
                app,
                "aux".into(),
                "Playbacks".into(),
                None,
                None,
                false,
                None,
            )
        });
    }

    #[test]
    fn only_failed_screen_initialization_destroys_the_window() {
        let mut destroyed = false;
        let result = super::finish_new_screen(Err("child failed".into()), || {
            destroyed = true;
            Ok(())
        });
        assert_eq!(result, Err("child failed".into()));
        assert!(destroyed);
        super::finish_new_screen(Ok(()), || panic!("destroyed a working screen")).unwrap();
    }

    fn attachment() -> serde_json::Value {
        json!({
            "server_url": "http://127.0.0.1:5471",
            "session": {"session_id": "s", "client_id": "c", "token": "t</script>\u{2028}", "desk": {"id": "d"}},
            "desk_token": null
        })
    }

    #[test]
    fn screen_attachment_script_stores_the_exact_attachment_as_one_string_literal() {
        let script = attachment_script(&attachment(), false).expect("valid attachment");
        let literal = script
            .split("sessionStorage.setItem(k,")
            .nth(1)
            .and_then(|rest| rest.strip_suffix(")}catch(_){}})();"))
            .expect("one stored literal");
        let stored: String = serde_json::from_str(literal).expect("a JSON string literal");
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&stored).unwrap(),
            attachment()
        );
        assert!(script.contains("const k=\"light.screen-attachment\";if(true)"));
    }

    #[test]
    fn screen_attachment_script_on_page_load_keeps_a_newer_handed_over_attachment() {
        let script = attachment_script(&attachment(), true).expect("valid attachment");
        assert!(script.contains("if(sessionStorage.getItem(k)===null)"));
    }

    #[test]
    fn screen_attachment_script_rejects_attachments_without_a_server_or_session() {
        assert_eq!(attachment_script(&json!({}), true), None);
        assert_eq!(
            attachment_script(
                &json!({"server_url": "javascript:alert(1)", "session": {"token": "t"}}),
                true
            ),
            None
        );
        assert_eq!(
            attachment_script(&json!({"server_url": "http://desk", "session": {}}), true),
            None
        );
    }

    #[test]
    fn fullscreen_resize_and_attachment_reconciliation_never_queues_an_exit_or_reentry() {
        for _ in 0..4 {
            assert_eq!(
                window_update(true, true),
                WindowUpdate {
                    apply_placement: false,
                    fullscreen: None,
                }
            );
        }
    }

    #[test]
    fn leaving_fullscreen_queues_one_exit_without_mutating_the_frame_during_transition() {
        assert_eq!(
            window_update(true, false),
            WindowUpdate {
                apply_placement: false,
                fullscreen: Some(false),
            }
        );
        assert_eq!(
            window_update(false, false),
            WindowUpdate {
                apply_placement: true,
                fullscreen: None,
            }
        );
    }

    #[test]
    fn entering_fullscreen_places_the_window_then_queues_only_one_entry() {
        assert_eq!(
            window_update(false, true),
            WindowUpdate {
                apply_placement: true,
                fullscreen: Some(true),
            }
        );
    }

    #[test]
    fn console_bounds_keep_position_and_enforce_the_existing_minimum_size() {
        assert_eq!(
            window_bounds(&json!({"x": 12, "y": -4, "width": 320, "height": 200})),
            Some(WindowBounds {
                x: 12.0,
                y: -4.0,
                width: 640.0,
                height: 480.0,
            })
        );
    }

    #[test]
    fn incomplete_console_bounds_are_ignored() {
        assert_eq!(
            window_bounds(&json!({"x": 12, "y": -4, "width": 800})),
            None
        );
    }
}
