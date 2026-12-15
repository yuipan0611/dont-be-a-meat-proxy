//! 哪些 App 用麥克風時算「在開會」。
//!
//! 以 bundle id 前綴比對：瀏覽器的聲音常來自 helper 程序（例如 `com.google.Chrome.helper`），
//! 前綴比對可以把它們歸回主程式。

/// 一個會議 App 的辨識規則。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MeetingApp {
    /// 顯示給使用者看的名稱。
    pub label: &'static str,
    /// bundle id 前綴。
    pub bundle_prefix: &'static str,
    /// 瀏覽器：用麥克風不一定是開會（可能是語音輸入），提示文字會比較保守。
    pub is_browser: bool,
}

const fn app(label: &'static str, bundle_prefix: &'static str) -> MeetingApp {
    MeetingApp { label, bundle_prefix, is_browser: false }
}

const fn browser(label: &'static str, bundle_prefix: &'static str) -> MeetingApp {
    MeetingApp { label, bundle_prefix, is_browser: true }
}

/// 已知的會議 App。順序有意義：較長、較精確的前綴放前面。
pub const KNOWN_APPS: &[MeetingApp] = &[
    app("Discord", "com.hnc.Discord"),
    app("Zoom", "us.zoom.xos"),
    app("Microsoft Teams", "com.microsoft.teams"),
    app("Slack", "com.tinyspeck.slackmacgap"),
    app("FaceTime", "com.apple.FaceTime"),
    app("Webex", "Cisco-Systems.Spark"),
    app("LINE", "jp.naver.line.mac"),
    app("Google Meet（App）", "com.google.Chrome.app."),
    browser("Google Chrome", "com.google.Chrome"),
    browser("Arc", "company.thebrowser.Browser"),
    browser("Microsoft Edge", "com.microsoft.edgemac"),
    browser("Safari", "com.apple.Safari"),
    browser("Safari", "com.apple.WebKit"),
    browser("Firefox", "org.mozilla.firefox"),
    browser("Brave", "com.brave.Browser"),
];

/// 找出 bundle id 屬於哪個會議 App；不是會議 App 就回傳 `None`。
pub fn classify(bundle_id: &str) -> Option<&'static MeetingApp> {
    KNOWN_APPS.iter().find(|a| bundle_id.starts_with(a.bundle_prefix))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognises_native_apps_and_browser_helpers() {
        assert_eq!(classify("com.hnc.Discord").unwrap().label, "Discord");
        assert_eq!(classify("com.hnc.Discord.helper").unwrap().label, "Discord");
        assert_eq!(classify("us.zoom.xos").unwrap().label, "Zoom");
        assert_eq!(classify("com.microsoft.teams2").unwrap().label, "Microsoft Teams");
        let chrome = classify("com.google.Chrome.helper").unwrap();
        assert_eq!(chrome.label, "Google Chrome");
        assert!(chrome.is_browser);
        assert_eq!(classify("com.google.Chrome.app.kjgfgldnnfoeklkmfkjfagphfepbbdan").unwrap().label, "Google Meet（App）");
    }

    #[test]
    fn ignores_other_apps() {
        assert!(classify("com.apple.VoiceMemos").is_none());
        assert!(classify("com.openai.chat").is_none());
    }
}
