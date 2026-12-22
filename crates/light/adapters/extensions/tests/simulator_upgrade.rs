//! Exercise the real package, approval, supervisor and wire protocol across an app upgrade.
use light_extensions_contract::{
    CanonicalControlIntent as Intent, FeedbackContext, FeedbackDelta, FeedbackSnapshot,
    ProgrammerKey, SpeedGroupControl,
};
use light_extensions_host::{
    BoundControlInput, DiscoveryOptions, ExtensionApplicationPorts, ExtensionManager,
    ExtensionManifest, ExtensionsConfiguration, HostControlContext, PortError, TelemetryEnvelope,
    discover_packages, load_extensions_configuration, simulator, write_extensions_configuration,
};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::sync::{Arc, mpsc};
use std::time::Duration;

const PROGRAM: &str = env!("CARGO_BIN_EXE_tl-hardware-simulator-extension");
type Bindings = BTreeMap<String, Intent>;
struct Ports(mpsc::Sender<(String, Bindings)>);

impl ExtensionApplicationPorts for Ports {
    fn feedback_snapshot(
        &self,
        context: &HostControlContext,
        bindings: &Bindings,
    ) -> FeedbackSnapshot {
        let _ = self.0.send((context.desk_id.clone(), bindings.clone()));
        FeedbackSnapshot {
            context: FeedbackContext {
                desk_id: context.desk_id.clone(),
                show_id: None,
                show_generation: 0,
            },
            revision: 1,
            controls: BTreeMap::new(),
        }
    }

    fn apply_control(
        &self,
        _: &HostControlContext,
        _: BoundControlInput,
    ) -> Result<Option<FeedbackDelta>, PortError> {
        Ok(None)
    }

    fn publish_telemetry(&self, _: TelemetryEnvelope) -> Result<(), PortError> {
        Ok(())
    }
}

struct Installation {
    root: PathBuf,
    extensions: PathBuf,
    path: PathBuf,
    manifest: PathBuf,
    config: ExtensionsConfiguration,
}

impl Drop for Installation {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

impl Installation {
    fn new() -> Self {
        let root = std::env::var_os("LIGHT_TMP_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../../.artifacts/tmp")
            })
            .join(format!("simulator-upgrade-{}", uuid::Uuid::new_v4()));
        let extensions = root.join("extensions");
        let path = root.join("extensions.json");
        let manifest = extensions
            .join(simulator::SIMULATOR_EXTENSION_ID)
            .join("extension.json");
        assert!(
            Command::new(PROGRAM)
                .arg("--install")
                .arg(&extensions)
                .arg(&path)
                .status()
                .unwrap()
                .success()
        );
        let mut config = load_extensions_configuration(&path).configuration;
        let instance = &mut config.instances[0];
        instance.desk_id = Some("balcony".into());
        instance
            .settings
            .insert("relay_address".into(), "127.0.0.1:0".into());
        Self {
            root,
            extensions,
            path,
            manifest,
            config,
        }
    }

    fn save(&self) {
        write_extensions_configuration(&self.path, &self.config).unwrap();
    }

    // Before the secondary encoders the installer had no fade bindings and RATE
    // controlled level. Keep the corresponding old declaration and approval.
    fn legacy(&mut self) {
        let mut manifest: ExtensionManifest =
            serde_json::from_slice(&fs::read(&self.manifest).unwrap()).unwrap();
        let bindings = &mut self.config.instances[0].control_bindings;
        bindings.retain(|id, _| !id.ends_with("-secondary") && !id.ends_with("-fade"));
        manifest
            .controls
            .retain(|item| bindings.contains_key(&item.id));
        for binding in bindings.values_mut() {
            if let Intent::SpeedGroup { control, .. } = binding
                && *control == SpeedGroupControl::Bpm
            {
                *control = SpeedGroupControl::Level;
            }
        }
        fs::write(&self.manifest, serde_json::to_vec(&manifest).unwrap()).unwrap();
        let catalog =
            discover_packages(&self.extensions, &self.config, &DiscoveryOptions::default());
        let digest = catalog.packages[0].package_digest.clone().unwrap();
        self.config.approved_packages.insert(manifest.id, digest);
        self.save();
    }

    fn manager(&self) -> (ExtensionManager<Ports>, mpsc::Receiver<(String, Bindings)>) {
        let (tx, rx) = mpsc::channel();
        let manager = ExtensionManager::new(
            self.extensions.clone(),
            self.path.clone(),
            Arc::new(Ports(tx)),
        )
        .with_simulator_host(PROGRAM.into());
        (manager, rx)
    }
}

#[test]
fn old_installation_gets_the_current_surface_without_reinstall_or_disk_writes() {
    let mut install = Installation::new();
    install.legacy();
    let unbound = "programmer-digit-2";
    assert!(
        install.config.instances[0]
            .control_bindings
            .remove(unbound)
            .is_some()
    );
    let remap = Intent::ProgrammerKey {
        key: ProgrammerKey::Two,
    };
    install.config.instances[0]
        .control_bindings
        .insert("programmer-digit-1".into(), remap.clone());
    install.save();
    let original = fs::read(&install.path).unwrap();
    let manifest = fs::read(&install.manifest).unwrap();
    let (_, mut expected) = simulator::simulator_controls();
    expected.remove(unbound);
    expected.insert("programmer-digit-1".into(), remap);
    for _ in 0..2 {
        let (mut manager, rx) = install.manager();
        let snapshot = manager.rescan();
        assert_eq!(snapshot.instances[0].executable, PathBuf::from(PROGRAM));
        let (desk, active) = rx.recv_timeout(Duration::from_secs(8)).unwrap();
        assert_eq!(desk, "balcony");
        assert_eq!(active, expected);
        manager.rescan();
        assert_eq!(
            manager.snapshot().instances[0]
                .health
                .as_ref()
                .unwrap()
                .launches,
            1
        );
        assert!(rx.try_recv().is_err());
        manager.stop();
        assert_eq!(fs::read(&install.path).unwrap(), original);
        assert_eq!(fs::read(&install.manifest).unwrap(), manifest);
    }
}

#[test]
fn a_current_rate_override_survives_and_rescan_adopts_a_changed_mapping() {
    let mut install = Installation::new();
    let (mut manager, rx) = install.manager();
    manager.rescan();
    let (_, defaults) = rx.recv_timeout(Duration::from_secs(8)).unwrap();
    assert_eq!(defaults, install.config.instances[0].control_bindings);
    let knob = "speed-group-1-encoder";
    let level = Intent::SpeedGroup {
        group: 'A',
        control: SpeedGroupControl::Level,
    };
    install.config.instances[0]
        .control_bindings
        .insert(knob.into(), level.clone());
    install.save();
    manager.rescan();
    assert_eq!(
        rx.recv_timeout(Duration::from_secs(8)).unwrap().1[knob],
        level
    );
}

#[test]
fn refresh_respects_opt_out_approval_and_invalid_configuration() {
    let mut install = Installation::new();
    let (mut manager, _) = install.manager();
    install.config.instances[0].enabled = false;
    install.save();
    assert!(manager.rescan().instances.is_empty());
    install.config.instances[0].enabled = true;
    install.config.approved_packages.clear();
    install.save();
    assert!(manager.rescan().instances.is_empty());
    install.legacy();
    fs::write(
        &install.manifest,
        [fs::read(&install.manifest).unwrap(), vec![b' ']].concat(),
    )
    .unwrap();
    assert!(manager.rescan().instances.is_empty());
    fs::write(&install.path, b"{").unwrap();
    assert!(manager.rescan().configuration_diagnostic.is_some());
    assert_eq!(fs::read(&install.path).unwrap(), b"{");
    fs::remove_file(&install.path).unwrap();
    assert!(manager.rescan().instances.is_empty());
    assert!(!install.path.exists());
}
