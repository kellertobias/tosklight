fn main() {
    println!("cargo:rerun-if-env-changed=LIGHT_RELEASE_VERSION");
    println!("cargo:rerun-if-changed=ui");
    tauri_build::build()
}
