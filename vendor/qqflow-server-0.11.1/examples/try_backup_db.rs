//! Local verification harness: try SQLCipher parameter combinations against a
//! QQ backup database with the key from QQ_DB_KEY, without building an index.
//!
//! Usage (with --features testing):
//!   set QQ_DB_KEY=<16-byte key>
//!   try_backup_db.exe <backup-db-path>
use anyhow::Result;
use rusqlite::{Connection, OpenFlags};
use qqflow_server::db::vfs;

fn try_combo(path: &str, key: &str, offset: bool, page: i64, iter: i64, hmac: &str) -> Result<i64> {
    let conn = if offset {
        vfs::ensure_installed()?;
        Connection::open_with_flags_and_vfs(path, OpenFlags::SQLITE_OPEN_READ_ONLY, vfs::VFS_NAME)?
    } else {
        Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?
    };
    conn.busy_timeout(std::time::Duration::from_millis(2000))?;
    let escaped = key.replace('\'', "''");
    conn.execute_batch(&format!(
        "PRAGMA cipher_page_size = {page};\n\
         PRAGMA key = '{escaped}';\n\
         PRAGMA kdf_iter = {iter};\n\
         PRAGMA cipher_hmac_algorithm = {hmac};\n\
         PRAGMA cipher_default_kdf_algorithm = PBKDF2_HMAC_SHA512;\n\
         PRAGMA cipher = 'aes-256-cbc';"
    ))?;
    let n: i64 = conn.query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get(0))?;
    anyhow::ensure!(n > 0, "empty sqlite_master");
    Ok(n)
}

fn main() {
    let path = match std::env::args().nth(1) {
        Some(p) => p,
        None => {
            println!("USAGE: try_backup_db <db-path> (key from QQ_DB_KEY)");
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
    let mut found = false;
    'outer: for offset in [true, false] {
        for page in [1024i64, 2048, 4096, 8192, 16384] {
            for iter in [4000i64, 64000, 256000] {
                for hmac in ["HMAC_SHA1", "HMAC_SHA256", "HMAC_SHA512"] {
                    if let Ok(n) = try_combo(&path, &key, offset, page, iter, hmac) {
                        println!(
                            "OK offset_1024={offset} page={page} kdf_iter={iter} hmac={hmac} tables={n}"
                        );
                        found = true;
                        break 'outer;
                    }
                }
            }
        }
    }
    if !found {
        println!("NO_COMBO_WITH_GIVEN_KEY");
    }
}
