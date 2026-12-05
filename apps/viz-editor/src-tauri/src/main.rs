#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! The ToskLight Viz editor.
//!
//! A rig-planning window: the same patch sheet the desk uses, over a planning document rather
//! than a running desk. It starts no server, joins no desk session, and outputs no DMX. The
//! visualizer renders whatever this document describes, lit by whatever console is actually on
//! the network.

mod annotation;
mod cad;
mod capture_launch;
mod company_logo;
mod contract;
mod demo;
mod discovery;
mod dmx_input;
mod drawing_tree;
mod local_api;
mod mcp;
mod model_import;
mod network_sources;
mod paperwork;
mod portable;
mod print_pages;
mod profile_update;
mod recent;
mod session;
#[cfg(test)]
mod session_source_tests;
mod sync;
mod underlay;
mod venue_groups;
mod venue_models;
mod verify;
mod visualizer;
mod windows;

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::Manager;

enum FixtureLibrarySource {
    Packages(PathBuf),
    /// An existing library, such as the desk's own, with the packages this editor ships beside it.
    Database {
        path: PathBuf,
        bundled: Option<PathBuf>,
    },
}

/// Where to serve the open document for a visualizer that launched this window.
///
/// The visualizer picks the port and passes it, because it is the one that has to connect. With
/// no address the editor simply runs on its own, which is what happens when an operator opens it
/// from the applications folder.
fn scene_address() -> Option<SocketAddr> {
    served_address(std::env::args().skip(1)).or_else(|| {
        std::env::var("TOSKLIGHT_VIZ_SCENE_ADDRESS")
            .ok()
            .and_then(|value| value.parse().ok())
    })
}

/// The address `--serve` names, read from arguments rather than from the process, so the rule can
/// be checked without a process that has them.
fn served_address(arguments: impl IntoIterator<Item = String>) -> Option<SocketAddr> {
    let mut arguments = arguments.into_iter();
    while let Some(argument) = arguments.next() {
        if argument == "--serve" {
            return arguments.next().and_then(|value| value.parse().ok());
        }
    }
    None
}

/// Whether the visualizer opened this window, rather than an operator opening the editor itself.
///
/// One product means one Dock tile. Opened on its own the editor is an application an operator
/// chose and keeps its own tile; opened by the visualizer it is a window of that application, and a
/// second tile for the same product is what an operator reads as two programs running.
///
/// Implied by `--serve`, which only the visualizer passes: it is how the visualizer says where to
/// serve the document it is about to connect to, so nothing else has a reason to send it.
fn opened_by_the_visualizer() -> bool {
    scene_address().is_some()
}

/// Where the shipped fixture packages live, so the fixture browser has something to offer.
fn fixture_library_source(app: &tauri::App) -> Result<Option<FixtureLibrarySource>, String> {
    let bundled = bundled_fixture_packages(app);
    if let Some(configured) = std::env::var_os("LIGHT_FIXTURE_LIBRARY") {
        let path = PathBuf::from(configured);
        return if path.is_dir() {
            Ok(Some(FixtureLibrarySource::Packages(path)))
        } else if path.is_file() {
            Ok(Some(FixtureLibrarySource::Database { path, bundled }))
        } else {
            Err(format!(
                "LIGHT_FIXTURE_LIBRARY names {}, which is neither a fixture-package directory nor a fixture database",
                path.display()
            ))
        };
    }
    if let Some(path) = bundled {
        return Ok(Some(FixtureLibrarySource::Packages(path)));
    }
    // Development: the desk's own runtime library, if this checkout has one. The desk installs the
    // checkout's packages only when it starts, so this editor installs them too; otherwise a part
    // added to the library since the desk last ran is missing here.
    Ok(option_env!("LIGHT_RUNTIME_DATA_DIR")
        .map(PathBuf::from)
        .map(|dir| dir.join("fixtures.sqlite"))
        .filter(|path| path.exists())
        .map(|path| FixtureLibrarySource::Database {
            path,
            bundled: checkout_fixture_packages(),
        }))
}

/// The packages an installed bundle carries in its resources, or a development build beside its
/// executable, where the resource directory does not look.
fn bundled_fixture_packages(app: &tauri::App) -> Option<PathBuf> {
    app.path()
        .resource_dir()
        .ok()
        .map(|dir| dir.join("fixture-library"))
        .into_iter()
        .chain(
            std::env::current_exe()
                .ok()
                .and_then(|executable| executable.parent().map(|dir| dir.join("fixture-library"))),
        )
        .find(|path| path.is_dir())
}

/// This checkout's own shipped packages, for a development build that patches from the desk library.
fn checkout_fixture_packages() -> Option<PathBuf> {
    Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../assets/fixture-library"))
        .filter(|path| path.is_dir())
}

/// Install the packages this editor ships into a library it was pointed at.
///
/// The desk installs its shipped packages when it starts, so a desk library lags an editor built
/// later with new ones until the desk runs again. Installing them here is what the desk would do: an
/// unchanged package is skipped and an operator's own revision is kept. A library that cannot take
/// them is still opened, only without the new packages.
fn install_bundled_packages(database: &std::path::Path, bundled: &std::path::Path) {
    let installed = light_fixture::FixtureLibrary::open(database)
        .and_then(|library| library.load_fixture_package_directory(bundled));
    if let Err(error) = installed {
        eprintln!(
            "could not install the shipped fixture packages from {} into {}: {error}",
            bundled.display(),
            database.display()
        );
    }
}

fn prepare_fixture_library(
    source: Option<FixtureLibrarySource>,
    app_data: &std::path::Path,
) -> Result<Option<PathBuf>, String> {
    let Some(source) = source else {
        return Ok(None);
    };
    match source {
        FixtureLibrarySource::Database { path, bundled } => {
            if let Some(bundled) = bundled {
                install_bundled_packages(&path, &bundled);
            }
            Ok(Some(path))
        }
        FixtureLibrarySource::Packages(packages) => {
            std::fs::create_dir_all(app_data).map_err(|error| {
                format!(
                    "could not create writable pre-visualizer data directory {}: {error}",
                    app_data.display()
                )
            })?;
            let database = app_data.join("fixtures.sqlite");
            let library = light_fixture::FixtureLibrary::open(&database).map_err(|error| {
                format!(
                    "could not open writable fixture database {}: {error}",
                    database.display()
                )
            })?;
            library
                .load_fixture_package_directory(&packages)
                .map_err(|error| {
                    format!(
                        "could not load bundled fixture packages from {} into {}: {error}",
                        packages.display(),
                        database.display()
                    )
                })?;
            Ok(Some(database))
        }
    }
}

/// Serve this editor's document to the network, and say where.
///
/// The visualizer that launched this window gets its own loopback address on the command line;
/// this is the other listener, the one a desk elsewhere in the building can reach when the
/// operator asks it to load what is planned here. It is read-only — the same routes the renderer
/// uses — and it costs one port.
fn announce_on_the_network(app: &tauri::App) {
    let session = app.state::<session::Session>();
    let discovery = app.state::<discovery::Discovery>();
    if let Ok(data) = crate::portable::app_data_dir(app) {
        discovery.set_downloads(data.join("shows"));
    }
    let source = session.scene_source();
    let bound =
        tauri::async_runtime::block_on(viz_planning::bind(SocketAddr::from(([0, 0, 0, 0], 0))));
    let (listener, address) = match bound {
        Ok(bound) => bound,
        Err(error) => {
            eprintln!("this editor will not be reachable on the network: {error}");
            return;
        }
    };
    tauri::async_runtime::spawn(async move {
        if let Err(error) = viz_planning::serve_on(source, listener).await {
            eprintln!("document server on {address}: {error}");
        }
    });
    discovery.start(address.port(), session.document_name());
}

/// Bind the editor-to-renderer scene source before Open Viz can be pressed.
///
/// This listener is intentionally independent from discovery: local visualization keeps working
/// even when the network-facing announcement cannot bind or advertise itself.
fn prepare_local_visualizer(app: &tauri::App) -> Result<(), String> {
    let source = app.state::<session::Session>().scene_source();
    let settings = visualizer::restored_renderer_settings()?;
    source.set_renderer_settings("editor-startup", settings)?;
    let (listener, address) = tauri::async_runtime::block_on(viz_planning::bind(SocketAddr::from(
        ([127, 0, 0, 1], 0),
    )))
    .map_err(|error| format!("could not prepare the local visualizer scene source: {error}"))?;
    tauri::async_runtime::spawn(async move {
        if let Err(error) = viz_planning::serve_on(source, listener).await {
            eprintln!("local visualizer scene source on {address}: {error}");
        }
    });
    app.manage(visualizer::VisualizerLauncher::for_editor_launch(
        address,
        scene_address(),
        std::env::var(viz_scene::input_monitor::MONITOR_ENV)
            .ok()
            .as_deref(),
        std::io::stdin(),
    ));
    Ok(())
}

/// Everything the editor prepares before its window appears: the fixture library, the recent or
/// default show, the local visualizer and API, and the `--verify` watch.
fn setup_editor(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    // Before the window is shown, so the tile never appears and then disappears.
    #[cfg(target_os = "macos")]
    if opened_by_the_visualizer() {
        let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    }
    if opened_by_the_visualizer()
        && let Some(window) = app.get_webview_window("main")
    {
        let _ = window.set_skip_taskbar(true);
    }
    let capture = capture_launch::configuration().map_err(std::io::Error::other)?;
    let source = if capture.is_some() {
        bundled_fixture_packages(app)
            .or_else(checkout_fixture_packages)
            .map(FixtureLibrarySource::Packages)
    } else {
        fixture_library_source(app).map_err(std::io::Error::other)?
    };
    let app_data = crate::portable::app_data_dir(app).map_err(std::io::Error::other)?;
    let library = prepare_fixture_library(source, &app_data).map_err(std::io::Error::other)?;
    let session = app.state::<session::Session>();
    session.set_library_path(library);
    if let Some(launch) = capture {
        capture_launch::open_private(&session, launch).map_err(std::io::Error::other)?;
    } else {
        session.set_binding_store(sync::SyncBindingStore::at(app_data.join("show-sync")));
        sync::install(app.handle(), &session);
        if let Ok(config) = app.path().app_config_dir() {
            let legacy = config
                .parent()
                .map(|parent| parent.join("de.tokenet.tosklight.viz-editor/recent-show"));
            session.set_recent_store(match legacy {
                Some(legacy) => {
                    recent::RecentShow::migrating_from(config.join("recent-show"), legacy)
                }
                None => recent::RecentShow::at(config.join("recent-show")),
            });
            session.reopen_recent();
        }
        if session.document_name().is_none() {
            let fallback = demo::open_default_copy(app.handle(), &session);
            session.complete_startup_fallback(&fallback);
            if let Err(error) = fallback {
                eprintln!("open the default Demo Show: {error}");
            }
        }
    }
    prepare_local_visualizer(app).map_err(std::io::Error::other)?;
    if capture.is_none() {
        announce_on_the_network(app);
    }
    // An editor whose local API will not start is still an editor. Say so and carry on
    // rather than refusing to open a window over a port an operator may never use.
    match local_api::start(app) {
        Ok(handle) => println!("local editing API on 127.0.0.1:{}", handle.port),
        Err(error) if capture.is_some() => return Err(std::io::Error::other(error).into()),
        Err(error) => eprintln!("{error}"),
    }
    if let Some(address) = scene_address().filter(|_| capture.is_none()) {
        let source = session.scene_source();
        tauri::async_runtime::spawn(async move {
            if let Err(error) = viz_planning::serve(source, address).await {
                eprintln!("scene source on {address}: {error}");
            }
        });
    }
    if let Some(launch) = capture {
        capture_launch::show_private(app, launch).map_err(std::io::Error::other)?;
    } else if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
    }
    // `--verify` opens the window, waits for the interface to report itself, and exits
    // with the verdict. Nothing in the build catches a window that opens white.
    if verify::requested() {
        let window = app.get_webview_window("main");
        verify::watch(
            app.state::<Arc<verify::SurfaceReady>>().inner().clone(),
            move || match window.as_ref().map(tauri::WebviewWindow::url) {
                Some(Ok(url)) => url.to_string(),
                Some(Err(error)) => format!("no readable URL: {error}"),
                None => "no main window".into(),
            },
        );
    }
    Ok(())
}

fn main() {
    let mut context = tauri::generate_context!();
    if let Err(error) = capture_launch::configure(context.config_mut()) {
        eprintln!("Architect private validation refused: {error}");
        std::process::exit(1);
    }
    portable::prepare("ToskLight Architect");
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(session::Session::default())
        .manage(cad::CadState::default())
        .manage(discovery::Discovery::default())
        .manage(dmx_input::DmxInputMonitor::default())
        .manage(network_sources::NetworkSourcesMonitor::default())
        .manage(Arc::new(verify::SurfaceReady::default()))
        .invoke_handler(tauri::generate_handler![
            paperwork::print_patch_paperwork,
            session::create_document,
            session::open_document,
            mcp::mcp_configuration,
            windows::open_editor_window,
            cad::cad_scene_snapshot,
            cad::cad_replace_selection,
            cad::cad_transform,
            cad::history::cad_undo,
            cad::history::cad_delete,
            cad::history::cad_add,
            cad::history::venue::cad_patch_venue,
            cad::history::cad_change_annotation,
            cad::history::cad_set_transforms,
            cad::numeric_placement::cad_set_numeric_transforms,
            cad::history::cad_redo,
            cad::cad_export_pdf,
            visualizer::open_visualizer,
            visualizer::visualizer_is_running,
            visualizer::renderer_settings,
            visualizer::save_renderer_settings,
            demo::open_demo_show,
            verify::surface_ready,
            session::document_summary,
            session::startup_recovery::startup_recovery,
            paperwork::save_document_paperwork,
            session::live_dmx_inputs,
            session::save_live_dmx_inputs,
            session::save_document_as,
            session::rename_document,
            session::patch_snapshot,
            session::patch_fixtures,
            session::media_layout,
            session::inspect_citp_server,
            session::discover_citp_servers,
            session::apply_media_intent,
            session::import_media_fallback,
            session::library_profiles,
            profile_update::fixture_profile_update,
            profile_update::update_fixture_profile,
            session::save_library_profile,
            session::delete_library_profile_revision,
            session::attribute_registry,
            session::fixture_body_catalogue,
            session::set_preview,
            session::clear_preview,
            session::preview_is_active,
            session::patch_layers,
            session::save_patch_layer,
            session::delete_patch_layer,
            session::fixture_visibility,
            session::save_fixture_visibility,
            session::fixture_notes,
            session::save_fixture_note,
            underlay::preview_cad_underlay,
            underlay::import_cad_underlay,
            underlay::cad_underlays,
            underlay::save_cad_underlay,
            print_pages::cad_print_pages,
            print_pages::save_cad_print_pages,
            underlay::delete_cad_underlay,
            annotation::cad_annotations,
            annotation::save_cad_annotation,
            annotation::delete_cad_annotation,
            drawing_tree::cad_drawing_tree,
            drawing_tree::save_cad_drawing_tree,
            venue_groups::cad_venue_groups,
            venue_groups::save_cad_venue_groups,
            company_logo::read_company_logo,
            company_logo::lighting_designer_default,
            company_logo::save_lighting_designer_default,
            session::export_mvr,
            session::preview_mvr,
            session::cancel_mvr_preview,
            session::import_mvr,
            session::recent_documents,
            session::recent_document_details,
            discovery::discovered_desks,
            discovery::show_library::load_from_desk,
            discovery::show_library::desk_shows,
            discovery::show_library::load_desk_show,
            discovery::show_library::source_desk,
            discovery::show_library::publish_to_desk,
            sync::sync_status,
            sync::sync_conflicts,
            sync::resolve_sync_conflict,
            sync::dismiss_sync_error,
            sync::set_sync_online,
            discovery::take_live_dmx_inputs_from_desk,
            dmx_input::received_dmx,
            dmx_input::stop_received_dmx,
            dmx_input::network_interfaces,
            network_sources::network_sources,
            network_sources::stop_network_sources,
            venue_models::import_venue_model,
        ])
        .setup(setup_editor)
        .build(context)
        .expect("failed to build the ToskLight Viz editor")
        .run(|app, event| {
            // ExitRequested can still be cancelled; only terminal exit owns this cleanup.
            if matches!(event, tauri::RunEvent::Exit) {
                if let Some(launcher) = app.try_state::<visualizer::VisualizerLauncher>() {
                    if let Err(error) = launcher.stop() {
                        eprintln!("{error}");
                    }
                }
            }
        })
}

#[cfg(test)]
mod tests {
    use super::{FixtureLibrarySource, prepare_fixture_library, served_address};
    use std::path::PathBuf;

    fn workspace(name: &str) -> PathBuf {
        let root = std::env::var_os("LIGHT_TMP_DIR").map_or_else(
            || PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../.artifacts/tmp"),
            PathBuf::from,
        );
        let directory = root
            .join("viz-editor-library-tests")
            .join(format!("{name}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&directory).unwrap();
        directory
    }

    fn shipped_packages() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../assets/fixture-library")
    }

    #[test]
    fn bundled_packages_populate_only_a_clean_writable_app_data_database() {
        let root = workspace("packaged-clean");
        let app_data = root.join("Application Support");
        let packages = shipped_packages();

        let database = prepare_fixture_library(
            Some(FixtureLibrarySource::Packages(packages.clone())),
            &app_data,
        )
        .expect("packaged fixture library")
        .expect("fixture database path");

        assert_eq!(database, app_data.join("fixtures.sqlite"));
        assert!(!database.starts_with(&packages));
        let library = light_fixture::FixtureLibrary::open(&database).expect("writable database");
        let profiles = library.profiles().expect("installed profiles");
        assert!(
            profiles.len() > 40,
            "the normal shipped library is available"
        );
        assert!(profiles.iter().any(|profile| {
            profile.manufacturer == "Generic" && profile.name == "Dimmer Profile"
        }));
        let tosklight_names = profiles
            .iter()
            .filter(|profile| profile.manufacturer == "ToskLight")
            .map(|profile| profile.name.as_str())
            .collect::<Vec<_>>();
        // The media server ships as one multi-head profile, not a Layer/Master pair.
        for expected in ["Media Server", "Visualizer Camera", "Visualizer Laser"] {
            assert!(tosklight_names.contains(&expected), "missing {expected}");
        }
        assert!(!tosklight_names.iter().any(|name| {
            name.to_lowercase().contains("music") || name.to_lowercase().contains("sparkler")
        }));

        prepare_fixture_library(Some(FixtureLibrarySource::Packages(packages)), &app_data)
            .expect("repeat startup is idempotent");
        assert_eq!(
            light_fixture::FixtureLibrary::open(&database)
                .unwrap()
                .profiles()
                .unwrap()
                .len(),
            profiles.len()
        );
    }

    /// A desk library the editor is pointed at gets the packages this editor ships, so a part added
    /// to the fixture library after the desk last ran can still be placed.
    #[test]
    fn an_existing_library_receives_the_packages_this_editor_ships() {
        let root = workspace("existing-database");
        let database = root.join("desk/fixtures.sqlite");
        std::fs::create_dir_all(database.parent().unwrap()).unwrap();
        drop(light_fixture::FixtureLibrary::open(&database).expect("desk library"));
        let bundled = root.join("Resources/fixture-library");
        std::fs::create_dir_all(&bundled).unwrap();
        let corner = "venue--four-point-truss-corner-2-way.toskfixture";
        std::fs::copy(shipped_packages().join(corner), bundled.join(corner)).unwrap();
        let has_corner = || {
            light_fixture::FixtureLibrary::open(&database)
                .unwrap()
                .profiles()
                .unwrap()
                .iter()
                .any(|profile| profile.name == "Four-Point Truss Corner 2-Way")
        };
        assert!(!has_corner(), "the desk has not installed the new part");

        let source = || FixtureLibrarySource::Database {
            path: database.clone(),
            bundled: Some(bundled.clone()),
        };
        let opened = prepare_fixture_library(Some(source()), &root.join("Application Support"))
            .expect("existing library")
            .expect("fixture database path");

        assert_eq!(
            opened, database,
            "the desk's library stays the one the editor uses"
        );
        assert!(has_corner(), "the shipped part is now in the library");
        prepare_fixture_library(Some(source()), &root.join("Application Support"))
            .expect("repeat startup is idempotent");
        assert!(has_corner());
    }

    #[test]
    fn corrupt_packaged_resources_name_both_source_and_database() {
        let root = workspace("packaged-corrupt");
        let packages = root.join("Resources/fixture-library");
        std::fs::create_dir_all(&packages).unwrap();
        std::fs::write(packages.join("broken.toskfixture"), b"not a package").unwrap();
        let app_data = root.join("Application Support");

        let error = prepare_fixture_library(
            Some(FixtureLibrarySource::Packages(packages.clone())),
            &app_data,
        )
        .expect_err("corrupt package is actionable");
        assert!(error.contains(&packages.display().to_string()));
        assert!(error.contains(&app_data.join("fixtures.sqlite").display().to_string()));
    }

    /// One product, one Dock tile. The editor keeps its own only when an operator opened it: what
    /// distinguishes the two is the address the visualizer passes so it can connect to the
    /// document, which nothing else has a reason to send.
    #[test]
    fn only_a_visualizer_launch_names_a_document_to_serve() {
        fn arguments(values: &[&str]) -> Vec<String> {
            values.iter().map(|value| (*value).to_owned()).collect()
        }
        assert_eq!(
            served_address(arguments(&["--serve", "127.0.0.1:51234"])),
            Some("127.0.0.1:51234".parse().expect("an address")),
        );
        assert_eq!(served_address(arguments(&[])), None, "opened on its own");
        assert_eq!(
            served_address(arguments(&["--verify"])),
            None,
            "a verification run is still the editor opened by itself"
        );
        assert_eq!(
            served_address(arguments(&["--serve"])),
            None,
            "an address that was never given is no address"
        );
        assert_eq!(
            served_address(arguments(&["--serve", "not an address"])),
            None,
        );
    }
}
