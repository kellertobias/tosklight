fn main() {
    println!("cargo:rerun-if-env-changed=GITHUB_SHA");
    let build = std::env::var("GITHUB_SHA")
        .ok()
        .filter(|s| s.len() >= 12 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .map(|s| s[..12].to_owned())
        .unwrap_or_else(|| "Local build".to_owned());
    println!("cargo:rustc-env=LIGHT_CONTROL_BUILD={build}");
    let frontend = std::env::var("LIGHT_CONTROL_FRONTEND_DIR").unwrap_or_else(|_| {
        format!(
            "{}/../../../../.artifacts/build/frontend/light-desktop",
            std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR")
        )
    });
    println!("cargo:rustc-env=LIGHT_CONTROL_FRONTEND_DIR={frontend}");
    println!("cargo:rerun-if-env-changed=LIGHT_CONTROL_FRONTEND_DIR");
    println!("cargo:rerun-if-changed={frontend}");
    println!("cargo:rerun-if-changed={frontend}/index.html");
    // Generated Help captures may be added without changing Rust source. Re-embed the
    // complete gallery instead of reusing a server binary cached before capture generation.
    println!(
        "cargo:rerun-if-changed={}/../../../../docs/help",
        std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR")
    );
}
