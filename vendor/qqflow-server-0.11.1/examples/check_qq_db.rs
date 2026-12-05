//! Local verification harness: try to open a QQ-NT-style SQLCipher database
//! read-only with a key from the environment, without building the full index.
//!
//! Usage (with --features testing):
//!   set QQ_DB_KEY=<16-byte key>
//!   check_qq_db.exe <nt_msg.db path>
use std::path::Path;

fn main() {
    let path = match std::env::args().nth(1) {
        Some(p) => p,
        None => {
            println!("USAGE: check_qq_db <db-path> (key from QQ_DB_KEY)");
            std::process::exit(2);
        }
    };
    let key = match std::env::var("QQ_DB_KEY") {
        Ok(k) if !k.is_empty() => k,
        _ => {
            println!("NO_KEY");
            std::process::exit(2);
        }
    };
    match qqflow_server::db::decrypt::open_live(Path::new(&path), &key) {
        Ok(conn) => match conn.query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get::<_, i64>(0)) {
            Ok(n) => println!("OPEN_OK sqlite_master_rows={n}"),
            Err(e) => println!("OPEN_OK_BUT_QUERY_FAIL {e}"),
        },
        Err(e) => println!("OPEN_FAIL {e:#}"),
    }
}
