//! 音訊格式轉換：多聲道 → 單聲道、任意取樣率 → 16 kHz、浮點 → 16-bit。
//! 錄音端統一輸出 16 kHz 單聲道 16-bit WAV，這是 Whisper 系列模型的原生格式。

pub const TARGET_RATE: u32 = 16_000;

/// 交錯排列的多聲道樣本取平均，變成單聲道。
pub fn downmix(interleaved: &[f32], channels: usize) -> Vec<f32> {
    if channels <= 1 {
        return interleaved.to_vec();
    }
    interleaved.chunks_exact(channels).map(|frame| frame.iter().sum::<f32>() / channels as f32).collect()
}

/// 串流用的線性內插重新取樣器（跨 callback 保留狀態，不會在切塊邊界產生斷點）。
#[derive(Debug, Clone)]
pub struct Resampler {
    step: f64,
    /// 下一個輸出樣本在「上一塊最後一個樣本 + 本塊」座標上的位置。
    pos: f64,
    last: f32,
}

impl Resampler {
    pub fn new(from_rate: u32, to_rate: u32) -> Self {
        Self { step: from_rate as f64 / to_rate as f64, pos: 0.0, last: 0.0 }
    }

    pub fn process(&mut self, input: &[f32], out: &mut Vec<f32>) {
        // 座標 0 是上一塊的最後一個樣本（self.last），座標 i+1 是 input[i]。
        let len = input.len() as f64;
        let sample = |i: usize| if i == 0 { self.last } else { input[i - 1] };
        loop {
            let i = self.pos.floor() as usize;
            if i + 1 > input.len() {
                break;
            }
            let frac = (self.pos - i as f64) as f32;
            let a = sample(i);
            let b = input[i];
            out.push(a + (b - a) * frac);
            self.pos += self.step;
        }
        if let Some(&last) = input.last() {
            self.last = last;
            self.pos -= len;
        }
    }
}

pub fn to_i16(sample: f32) -> i16 {
    (sample.clamp(-1.0, 1.0) * i16::MAX as f32).round() as i16
}

/// 小端序 16-bit 位元組 → 樣本；奇數長度時保留最後一個位元組給下一次。
pub fn s16le_to_samples(carry: &mut Vec<u8>, bytes: &[u8]) -> Vec<i16> {
    carry.extend_from_slice(bytes);
    let usable = carry.len() - carry.len() % 2;
    let samples = carry[..usable].chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]])).collect();
    carry.drain(..usable);
    samples
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn downmix_averages_channels() {
        assert_eq!(downmix(&[1.0, 0.0, 0.5, 0.5], 2), vec![0.5, 0.5]);
        assert_eq!(downmix(&[0.25, 0.75], 1), vec![0.25, 0.75]);
    }

    #[test]
    fn resampler_keeps_duration_across_chunks() {
        let mut r = Resampler::new(48_000, TARGET_RATE);
        let mut out = Vec::new();
        let chunk = vec![0.1f32; 480];
        for _ in 0..100 {
            r.process(&chunk, &mut out);
        }
        // 1 秒 48 kHz → 約 16000 個樣本（誤差一個以內）。
        assert!((out.len() as i64 - 16_000).abs() <= 1, "got {}", out.len());
    }

    #[test]
    fn resampler_interpolates_linearly() {
        let mut r = Resampler::new(2, 4);
        let mut out = Vec::new();
        r.process(&[1.0, 1.0], &mut out);
        // 從 last=0 漸升到 1。
        assert_eq!(out, vec![0.0, 0.5, 1.0, 1.0]);
    }

    #[test]
    fn s16le_handles_split_bytes() {
        let mut carry = Vec::new();
        assert_eq!(s16le_to_samples(&mut carry, &[0x01, 0x00, 0xff]), vec![1]);
        assert_eq!(s16le_to_samples(&mut carry, &[0xff]), vec![-1]);
        assert!(carry.is_empty());
    }

    #[test]
    fn to_i16_clamps() {
        assert_eq!(to_i16(2.0), i16::MAX);
        assert_eq!(to_i16(-2.0), -i16::MAX);
        assert_eq!(to_i16(0.0), 0);
    }
}
