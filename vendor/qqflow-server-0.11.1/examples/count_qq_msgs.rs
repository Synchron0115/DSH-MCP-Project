//! Count rows in the two QQ NT message tables so an index build can report a
//! real percentage. Read-only; key from QQ_DB_KEY.
//!
//! Usage: count_qq_msgs.exe <nt_msg.db>
use anyhow::Result;
use rusqlite::Connection;

fn main() -> Result<()> {
    let path = std::env::args().nth(1).expect("usage: count_qq_msgs <db>");
    let key = std::env::var("QQ_DB_KEY").expect("QQ_DB_KEY must be set");
    let conn = qqflow_server::db::decrypt::open_live(std::path::Path::new(&path), &key)?;
    for table in ["group_msg_table", "c2c_msg_table"] {
        let n: i64 = conn.query_row(&format!("SELECT count(*) FROM \"{table}\""), [], |r| r.get(0))?;
        println!("{table} rows={n}");
    }
    Ok(())
}
