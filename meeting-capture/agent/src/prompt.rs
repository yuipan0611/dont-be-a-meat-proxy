//! 問使用者要不要開始會議記錄。
//!
//! 原型用 AppleScript 對話框：不需要額外的通知權限，也不用打包成 .app。
//! 之後做成選單列 App 時再換成原生通知。

use std::process::Command;

use crate::apps::MeetingApp;

/// 對話框要顯示的文字（純函式，方便測試）。
pub fn question(app: &MeetingApp) -> String {
    if app.is_browser {
        format!("{} 正在使用麥克風，好像在開線上會議。\n要開始會議記錄嗎？\n\n會錄下你的麥克風和電腦播放的聲音，結束後轉成逐字稿。", app.label)
    } else {
        format!("偵測到 {} 正在通話。\n要開始會議記錄嗎？\n\n會錄下你的麥克風和電腦播放的聲音，結束後轉成逐字稿。", app.label)
    }
}

/// AppleScript 字串跳脫。
pub fn applescript_quote(text: &str) -> String {
    format!("\"{}\"", text.replace('\\', "\\\\").replace('"', "\\\""))
}

/// 顯示對話框；使用者按「開始記錄」回傳 true。60 秒沒回應視為不要。
pub fn ask_to_record(app: &MeetingApp) -> bool {
    let script = format!(
        "display dialog {} with title {} buttons {{\"不用\", \"開始記錄\"}} default button \"開始記錄\" giving up after 60",
        applescript_quote(&question(app)),
        applescript_quote("yui貓 會議記錄"),
    );
    match Command::new("osascript").arg("-e").arg(script).output() {
        Ok(out) => String::from_utf8_lossy(&out.stdout).contains("button returned:開始記錄"),
        Err(err) => {
            eprintln!("[agent] 無法顯示對話框：{err}");
            false
        }
    }
}

/// 簡單的系統通知（不等回應）。
pub fn notify(text: &str) {
    let script = format!("display notification {} with title {}", applescript_quote(text), applescript_quote("yui貓 會議記錄"));
    let _ = Command::new("osascript").arg("-e").arg(script).status();
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::apps::classify;

    #[test]
    fn browser_wording_is_tentative() {
        assert!(question(classify("com.google.Chrome").unwrap()).contains("好像在開線上會議"));
        assert!(question(classify("com.hnc.Discord").unwrap()).starts_with("偵測到 Discord 正在通話"));
    }

    #[test]
    fn quotes_are_escaped() {
        assert_eq!(applescript_quote(r#"a "b" \c"#), r#""a \"b\" \\c""#);
    }
}
