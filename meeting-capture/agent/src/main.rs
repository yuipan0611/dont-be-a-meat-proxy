//! yui貓 會議記錄（原型）
//!
//! meeting-capture watch   常駐：偵測會議 → 問要不要記錄 → 錄兩軌 → 會議結束後轉逐字稿（預設）
//! meeting-capture list    列出此刻正在用麥克風的程式（除錯用）
//! meeting-capture record  手動錄音，按 Enter 停止後轉逐字稿
//!
//! 設定（環境變數）：
//!   MEETING_CAPTURE_DIR  錄音與逐字稿存放處（預設 ~/Documents/yui-cat-meetings）
//!   AUDIOTEE_BIN         AudioTee 執行檔（預設在 PATH 找 audiotee）
//!   MEETING_STT_DIR      meeting-capture/stt 的路徑（預設為編譯時的相對位置）
//!   NODE_BIN             Node 22.18+（預設 node）
//!   STT_*、CLOUDFLARE_*  交給 STT 程式，見 meeting-capture/stt/src/registry.ts

#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

mod apps;
mod detector;
mod pcm;
mod prompt;

#[cfg(target_os = "macos")]
mod macos_audio;
#[cfg(target_os = "macos")]
mod recorder;

use std::path::PathBuf;

fn env_or(name: &str, default: &str) -> String {
    std::env::var(name).ok().filter(|v| !v.is_empty()).unwrap_or_else(|| default.to_string())
}

fn output_root() -> PathBuf {
    match std::env::var("MEETING_CAPTURE_DIR") {
        Ok(dir) if !dir.is_empty() => PathBuf::from(dir),
        _ => PathBuf::from(env_or("HOME", ".")).join("Documents").join("yui-cat-meetings"),
    }
}

/// 以本機時間命名一場會議的資料夾，例如 `2026-12-15_1430_Discord`。
fn meeting_dir_name(label: &str) -> String {
    let stamp = std::process::Command::new("date")
        .arg("+%Y-%m-%d_%H%M%S")
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)));
    let safe: String = label.chars().map(|c| if c.is_alphanumeric() { c } else { '-' }).collect();
    format!("{stamp}_{safe}")
}

/// 呼叫 TypeScript 的 STT 程式，產生 transcript.md 與 transcript.json。
fn transcribe(dir: &std::path::Path, title: &str) -> Result<PathBuf, String> {
    let stt_dir = env_or("MEETING_STT_DIR", concat!(env!("CARGO_MANIFEST_DIR"), "/../stt"));
    let out = dir.join("transcript.md");
    let status = std::process::Command::new(env_or("NODE_BIN", "node"))
        .arg(PathBuf::from(&stt_dir).join("src").join("cli.ts"))
        .arg("--track")
        .arg(format!("我={}", dir.join("mic.wav").display()))
        .arg("--track")
        .arg(format!("其他人={}", dir.join("system.wav").display()))
        .arg("--title")
        .arg(title)
        .arg("--out")
        .arg(&out)
        .arg("--json")
        .arg(dir.join("transcript.json"))
        .status()
        .map_err(|e| format!("無法執行 Node：{e}"))?;
    if status.success() {
        Ok(out)
    } else {
        Err(format!("轉逐字稿失敗（{status}），錄音檔保留在 {}", dir.display()))
    }
}

#[cfg(target_os = "macos")]
fn run(command: &str) -> Result<(), String> {
    use std::time::{Duration, Instant};

    use detector::{Detector, Event, Timing};

    let audiotee = env_or("AUDIOTEE_BIN", "audiotee");
    match command {
        "list" => {
            for u in macos_audio::mic_users()? {
                let app = apps::classify(&u.bundle_id).map(|a| a.label).unwrap_or("（不是會議 App）");
                println!("{:>6}  {:<45} {}", u.pid, u.bundle_id, app);
            }
            Ok(())
        }
        "record" => {
            let dir = output_root().join(meeting_dir_name("manual"));
            let rec = recorder::Recording::start(dir, &audiotee)?;
            eprintln!("[agent] 錄音中，存到 {}。按 Enter 停止。", rec.dir.display());
            let mut line = String::new();
            let _ = std::io::stdin().read_line(&mut line);
            let dir = rec.stop();
            let out = transcribe(&dir, "會議逐字稿")?;
            eprintln!("[agent] 逐字稿：{}", out.display());
            Ok(())
        }
        "watch" => {
            macos_audio::mic_users()?; // 先確認 macOS 版本支援
            eprintln!("[agent] 開始偵測會議（只看麥克風是否被會議 App 使用，不聽內容）。Ctrl-C 結束。");
            let mut detector = Detector::new(Timing::default());
            let mut recording: Option<(recorder::Recording, &'static str)> = None;
            loop {
                let users: Vec<String> = macos_audio::mic_users().unwrap_or_default().into_iter().map(|u| u.bundle_id).collect();
                match detector.observe(&users, Instant::now()) {
                    Some(Event::Started(app)) => {
                        eprintln!("[agent] 偵測到 {} 在使用麥克風", app.label);
                        if prompt::ask_to_record(app) {
                            let dir = output_root().join(meeting_dir_name(app.label));
                            match recorder::Recording::start(dir, &audiotee) {
                                Ok(rec) => {
                                    eprintln!("[agent] 開始記錄：{}", rec.dir.display());
                                    recording = Some((rec, app.label));
                                }
                                Err(e) => {
                                    eprintln!("[agent] {e}");
                                    prompt::notify(&format!("沒辦法開始錄音：{e}"));
                                }
                            }
                        }
                    }
                    Some(Event::Ended(app)) => {
                        eprintln!("[agent] {} 已放開麥克風，會議結束", app.label);
                        if let Some((rec, label)) = recording.take() {
                            let dir = rec.stop();
                            prompt::notify("會議結束，正在轉成逐字稿…");
                            match transcribe(&dir, &format!("{label} 會議逐字稿")) {
                                Ok(out) => prompt::notify(&format!("逐字稿完成：{}", out.display())),
                                Err(e) => prompt::notify(&e),
                            }
                        }
                    }
                    None => {}
                }
                std::thread::sleep(Duration::from_secs(1));
            }
        }
        other => Err(format!("不認得的指令：{other}（可用：watch、list、record）")),
    }
}

#[cfg(not(target_os = "macos"))]
fn run(_command: &str) -> Result<(), String> {
    Err("這個原型只支援 macOS 14.2 以上".to_string())
}

fn main() {
    let command = std::env::args().nth(1).unwrap_or_else(|| "watch".to_string());
    if let Err(e) = run(&command) {
        eprintln!("[agent] {e}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn meeting_dir_name_is_filesystem_safe() {
        let name = meeting_dir_name("Google Meet（App）");
        assert!(name.ends_with("_Google-Meet-App-"));
        assert!(!name.contains(' '));
    }
}
