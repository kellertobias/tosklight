#[tauri::command]
fn print_patch_paperwork(webview: tauri::Webview) -> Result<(), String> {
    webview.print().map_err(|error| error.to_string())
}

#[tauri::command]
async fn open_os_file_manager(directory: std::path::PathBuf) -> Result<(), String> {
    if !directory.is_absolute() || !directory.is_dir() {
        return Err("The selected directory is unavailable.".into());
    }
    #[cfg(target_os = "windows")]
    let mut command = tokio::process::Command::new("explorer.exe");
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut open = tokio::process::Command::new("/usr/bin/open");
        open.args(["-a", "Finder"]);
        open
    };
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let mut command = tokio::process::Command::new("xdg-open");

    // Explorer expects ordinary drive and UNC paths instead of canonical Win32 prefixes.
    let mut child = command
        .arg(dunce::simplified(&directory))
        .spawn()
        .map_err(|error| format!("Cannot start the OS file manager: {error}"))?;
    // Explorer may return a nonzero status on a successful handoff to an existing window.
    #[cfg(target_os = "windows")]
    tauri::async_runtime::spawn(async move {
        let _ = child.wait().await;
    });
    #[cfg(not(target_os = "windows"))]
    if !child.wait().await.map_err(|e| e.to_string())?.success() {
        return Err("The OS file manager could not open this folder.".into());
    }
    Ok(())
}

pub(crate) fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(crate::visualizer::Visualizer::default())
        .manage(crate::stage_pane::StagePanes::default())
        .on_menu_event(crate::menu::handle_event)
        .invoke_handler(tauri::generate_handler![
            print_patch_paperwork,
            open_os_file_manager,
            crate::windows::current_window_fullscreen,
            crate::windows::set_current_window_fullscreen,
            crate::windows::list_console_displays,
            crate::windows::open_console_screen,
            crate::windows::close_console_screen,
            crate::windows::hide_console_screen,
            crate::visualizer::open_visualizer,
            crate::visualizer::close_visualizer,
            crate::visualizer::visualizer_state,
            crate::visualizer::visualizer_renderer,
            crate::stage_pane::stage_pane_available,
            crate::stage_pane::open_stage_pane,
            crate::stage_pane::set_stage_pane,
            crate::stage_pane::set_stage_pane_visibility,
            crate::stage_pane::close_stage_pane,
            crate::stage_pane::stage_pane_input,
            crate::stage_pane::still::start_stage_pane_capture,
            crate::stage_pane::still::cancel_stage_pane_capture,
            crate::stage_pane::still::open_stage_pane_capture,
            crate::stage_pane::set_stage_pane_picture,
            crate::stage_pane::set_stage_pane_selection,
            crate::stage_pane::stage_pane_status,
            crate::stage_pane::take_stage_pane_benchmark_samples,
            crate::stage_pane::take_stage_pane_picks,
            crate::stage_pane::stage_pane_camera,
            crate::stage_pane::place_stage_pane_camera,
            crate::lifecycle::exit_desktop_app,
            crate::lifecycle::cancel_quit,
            crate::lifecycle::frontend_ready,
            crate::packaged_benchmark::packaged_stage_benchmark_config,
            crate::packaged_benchmark::packaged_stage_benchmark_prepared,
            crate::packaged_benchmark::exercise_packaged_stage_benchmark_visibility,
            crate::packaged_benchmark::focus_packaged_stage_benchmark_window,
            crate::packaged_benchmark::append_packaged_stage_benchmark_sample
        ])
        .setup(|app| {
            crate::host_window::install(app)?;
            crate::lifecycle::setup(app);
            crate::menu::install(app)?;
            crate::server::setup(app)?;
            crate::stage_pane::drive(&app.handle().clone());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build ToskLight control UI")
        .run(|handle, event| crate::lifecycle::handle_run_event(handle, &event));
}
