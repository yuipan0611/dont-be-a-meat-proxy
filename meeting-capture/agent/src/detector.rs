//! 把「此刻哪些 App 在用麥克風」的快照，轉成「會議開始／結束」事件。
//!
//! 和 Notion、Granola 一樣只看麥克風有沒有被會議 App 使用，不聽內容。
//! 加上防抖動：麥克風要連續被用一段時間才算開始（避免按一下語音輸入就跳提示），
//! 放開一段時間才算結束（避免靜音或切換裝置時誤判）。

use std::time::{Duration, Instant};

use crate::apps::{classify, MeetingApp};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    Started(&'static MeetingApp),
    Ended(&'static MeetingApp),
}

#[derive(Debug, Clone, Copy)]
pub struct Timing {
    /// 麥克風要被同一個會議 App 連續使用多久，才算會議開始。
    pub start_after: Duration,
    /// 麥克風放開多久，才算會議結束。
    pub end_after: Duration,
}

impl Default for Timing {
    fn default() -> Self {
        Self { start_after: Duration::from_secs(3), end_after: Duration::from_secs(15) }
    }
}

#[derive(Debug)]
enum State {
    Idle,
    Pending { app: &'static MeetingApp, since: Instant },
    Active { app: &'static MeetingApp, released_since: Option<Instant> },
}

#[derive(Debug)]
pub struct Detector {
    timing: Timing,
    state: State,
}

impl Detector {
    pub fn new(timing: Timing) -> Self {
        Self { timing, state: State::Idle }
    }

    /// 目前正在進行的會議 App（已開始、尚未結束）。
    #[allow(dead_code)]
    pub fn active(&self) -> Option<&'static MeetingApp> {
        match self.state {
            State::Active { app, .. } => Some(app),
            _ => None,
        }
    }

    /// 餵入一次快照：`mic_users` 是正在用麥克風的程式 bundle id（不含本工具自己）。
    pub fn observe<S: AsRef<str>>(&mut self, mic_users: &[S], now: Instant) -> Option<Event> {
        // 原生 App 優先於瀏覽器：同時開著 Discord 和 Chrome 時，以 Discord 為準。
        let mut apps: Vec<&'static MeetingApp> = mic_users.iter().filter_map(|b| classify(b.as_ref())).collect();
        apps.sort_by_key(|a| a.is_browser);
        let current = apps.first().copied();

        match (&self.state, current) {
            (State::Idle, Some(app)) => {
                self.state = State::Pending { app, since: now };
                self.check_pending(now)
            }
            (State::Idle, None) => None,
            (State::Pending { app: pending, .. }, Some(app)) if *pending != app => {
                self.state = State::Pending { app, since: now };
                None
            }
            (State::Pending { .. }, Some(_)) => self.check_pending(now),
            (State::Pending { .. }, None) => {
                self.state = State::Idle;
                None
            }
            (State::Active { app, .. }, Some(_)) => {
                // 會議中換了 App 仍算同一場；麥克風又被用了，取消結束倒數。
                self.state = State::Active { app, released_since: None };
                None
            }
            (State::Active { app, released_since }, None) => {
                let app = *app;
                let since = released_since.unwrap_or(now);
                if now.duration_since(since) >= self.timing.end_after {
                    self.state = State::Idle;
                    Some(Event::Ended(app))
                } else {
                    self.state = State::Active { app, released_since: Some(since) };
                    None
                }
            }
        }
    }

    fn check_pending(&mut self, now: Instant) -> Option<Event> {
        if let State::Pending { app, since } = self.state {
            if now.duration_since(since) >= self.timing.start_after {
                self.state = State::Active { app, released_since: None };
                return Some(Event::Started(app));
            }
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn secs(start: Instant, s: u64) -> Instant {
        start + Duration::from_secs(s)
    }

    #[test]
    fn starts_after_sustained_use_and_ends_after_release() {
        let t0 = Instant::now();
        let mut d = Detector::new(Timing::default());
        assert_eq!(d.observe(&["com.hnc.Discord"], t0), None);
        assert_eq!(d.observe(&["com.hnc.Discord"], secs(t0, 2)), None);
        let started = d.observe(&["com.hnc.Discord"], secs(t0, 3));
        assert!(matches!(started, Some(Event::Started(a)) if a.label == "Discord"));
        assert_eq!(d.observe::<&str>(&[], secs(t0, 10)), None);
        assert_eq!(d.observe::<&str>(&[], secs(t0, 20)), None);
        assert!(matches!(d.observe::<&str>(&[], secs(t0, 25)), Some(Event::Ended(a)) if a.label == "Discord"));
        assert!(d.active().is_none());
    }

    #[test]
    fn short_mic_use_does_not_trigger() {
        let t0 = Instant::now();
        let mut d = Detector::new(Timing::default());
        d.observe(&["com.google.Chrome.helper"], t0);
        assert_eq!(d.observe::<&str>(&[], secs(t0, 1)), None);
        assert_eq!(d.observe(&["com.google.Chrome.helper"], secs(t0, 2)), None);
        assert!(d.active().is_none());
    }

    #[test]
    fn brief_release_during_meeting_is_ignored() {
        let t0 = Instant::now();
        let mut d = Detector::new(Timing::default());
        d.observe(&["us.zoom.xos"], t0);
        d.observe(&["us.zoom.xos"], secs(t0, 3));
        d.observe::<&str>(&[], secs(t0, 5));
        assert_eq!(d.observe(&["us.zoom.xos"], secs(t0, 12)), None);
        assert_eq!(d.observe::<&str>(&[], secs(t0, 22)), None);
        assert_eq!(d.active().unwrap().label, "Zoom");
    }

    #[test]
    fn native_app_wins_over_browser_and_others_are_ignored() {
        let t0 = Instant::now();
        let mut d = Detector::new(Timing { start_after: Duration::ZERO, end_after: Duration::from_secs(1) });
        let ev = d.observe(&["com.apple.VoiceMemos", "com.google.Chrome", "com.microsoft.teams2"], t0);
        assert!(matches!(ev, Some(Event::Started(a)) if a.label == "Microsoft Teams"));
        let mut d2 = Detector::new(Timing::default());
        assert_eq!(d2.observe(&["com.apple.VoiceMemos"], t0), None);
        assert_eq!(d2.observe(&["com.apple.VoiceMemos"], secs(t0, 10)), None);
    }
}
