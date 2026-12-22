#![forbid(unsafe_code)]

// @tour orientation:10 Thin process entry point
fn main() -> anyhow::Result<()> {
    if light_headless_runtime::run_simulator_child()? {
        return Ok(());
    }
    light_headless_runtime::build_tokio_runtime()?
        .block_on(async { light_headless_runtime::run().await })
}
