//! Local verification harness (not part of the qqflow-server API surface).
//!
//! Builds a synthetic SQLCipher QQ-NT-shaped database with the repository's
//! `testing` fixture builder so the HTTP API and MCP server can be exercised
//! end to end without touching any real QQ data.
//!
//! Usage (with `--features testing`):
//!   cargo build --release --example make_fake_db --features testing
//!   ./target/release/examples/make_fake_db.exe <nt_db_dir>
use std::path::PathBuf;

fn main() -> anyhow::Result<()> {
    let dir = PathBuf::from(
        std::env::args().nth(1).expect("usage: make_fake_db <nt_db_dir>"),
    );
    std::fs::create_dir_all(&dir)?;
    let db = qqflow_server::testing::build_source_with_rows(&dir, 48);
    let _ = qqflow_server::testing::write_fake_group_info(&dir);
    let _ = qqflow_server::testing::write_fake_profile_info(&dir);
    println!("DB={}", db.display());
    println!("QQ={}", qqflow_server::testing::FAKE_QQ);
    println!("KEY={}", qqflow_server::testing::FAKE_KEY);
    Ok(())
}
