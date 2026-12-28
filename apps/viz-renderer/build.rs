fn main() {
    // Building alongside the desktop can enable rfd's TaskDialogIndirect
    // import through Cargo feature unification. The helper is its own process
    // and cannot inherit the desktop's Common Controls v6 manifest.
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        println!("cargo:rustc-link-arg-bin=viz-renderer=/MANIFEST:EMBED");
        println!(
            "cargo:rustc-link-arg-bin=viz-renderer=/MANIFESTDEPENDENCY:type='win32' name='Microsoft.Windows.Common-Controls' version='6.0.0.0' processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'"
        );
    }
}
