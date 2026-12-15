//! 錄兩條音軌：
//! - `mic.wav`：自己的麥克風（cpal，走 Core Audio，需要麥克風權限）
//! - `system.wav`：電腦播放的聲音，也就是其他與會者（AudioTee，Core Audio process tap，
//!   macOS 14.2+，需要「系統錄音」權限，不用裝 BlackHole、不改音訊輸出設定）
//!
//! 兩軌都存成 16 kHz 單聲道 16-bit WAV。

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::thread::JoinHandle;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{SampleFormat, Stream};

use crate::pcm::{downmix, s16le_to_samples, to_i16, Resampler, TARGET_RATE};

type WavWriter = hound::WavWriter<std::io::BufWriter<std::fs::File>>;

fn wav_writer(path: &Path) -> Result<WavWriter, String> {
    let spec = hound::WavSpec { channels: 1, sample_rate: TARGET_RATE, bits_per_sample: 16, sample_format: hound::SampleFormat::Int };
    hound::WavWriter::create(path, spec).map_err(|e| format!("無法建立 {}：{e}", path.display()))
}

pub struct Recording {
    pub dir: PathBuf,
    mic_stream: Stream,
    mic_tx: Option<mpsc::Sender<Vec<i16>>>,
    mic_thread: Option<JoinHandle<()>>,
    tee: Child,
    tee_thread: Option<JoinHandle<()>>,
}

pub fn mic_path(dir: &Path) -> PathBuf {
    dir.join("mic.wav")
}

pub fn system_path(dir: &Path) -> PathBuf {
    dir.join("system.wav")
}

impl Recording {
    pub fn start(dir: PathBuf, audiotee_bin: &str) -> Result<Self, String> {
        std::fs::create_dir_all(&dir).map_err(|e| format!("無法建立資料夾 {}：{e}", dir.display()))?;

        // 系統音訊：AudioTee 輸出 16 kHz s16le 到 stdout。
        let mut tee = Command::new(audiotee_bin)
            .args(["--sample-rate", "16000"])
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("無法啟動 AudioTee（{audiotee_bin}）：{e}。請先安裝，見 meeting-capture/README.md"))?;
        let mut stdout = tee.stdout.take().ok_or("AudioTee 沒有 stdout")?;
        let mut system_writer = wav_writer(&system_path(&dir))?;
        let tee_thread = std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            let mut carry = Vec::new();
            while let Ok(n) = stdout.read(&mut buf) {
                if n == 0 {
                    break;
                }
                for s in s16le_to_samples(&mut carry, &buf[..n]) {
                    let _ = system_writer.write_sample(s);
                }
            }
            let _ = system_writer.finalize();
        });

        // 麥克風：預設輸入裝置，轉成 16 kHz 單聲道。
        let device = cpal::default_host().default_input_device().ok_or("找不到麥克風")?;
        let config = device.default_input_config().map_err(|e| format!("讀不到麥克風設定：{e}"))?;
        let channels = config.channels() as usize;
        let format = config.sample_format();
        let stream_config: cpal::StreamConfig = config.into();
        let (mic_tx, mic_rx) = mpsc::channel::<Vec<i16>>();
        let mut mic_writer = wav_writer(&mic_path(&dir))?;
        let mic_thread = std::thread::spawn(move || {
            for chunk in mic_rx {
                for s in chunk {
                    let _ = mic_writer.write_sample(s);
                }
            }
            let _ = mic_writer.finalize();
        });

        let mut resampler = Resampler::new(stream_config.sample_rate.0, TARGET_RATE);
        let tx = mic_tx.clone();
        let mut push = move |mono: Vec<f32>| {
            let mut out = Vec::with_capacity(mono.len());
            resampler.process(&mono, &mut out);
            let _ = tx.send(out.into_iter().map(to_i16).collect());
        };
        let on_error = |e| eprintln!("[agent] 麥克風錯誤：{e}");
        let mic_stream = match format {
            SampleFormat::F32 => device.build_input_stream(&stream_config, move |data: &[f32], _: &_| push(downmix(data, channels)), on_error, None),
            SampleFormat::I16 => device.build_input_stream(
                &stream_config,
                move |data: &[i16], _: &_| {
                    let f: Vec<f32> = data.iter().map(|&s| s as f32 / 32768.0).collect();
                    push(downmix(&f, channels))
                },
                on_error,
                None,
            ),
            other => return Err(format!("不支援的麥克風格式：{other:?}")),
        }
        .map_err(|e| format!("無法開啟麥克風（請到 系統設定 → 隱私權與安全性 → 麥克風 允許）：{e}"))?;
        mic_stream.play().map_err(|e| format!("麥克風無法開始錄音：{e}"))?;

        Ok(Self { dir, mic_stream, mic_tx: Some(mic_tx), mic_thread: Some(mic_thread), tee, tee_thread: Some(tee_thread) })
    }

    /// 停止錄音並把兩個 WAV 檔寫完。
    pub fn stop(mut self) -> PathBuf {
        let _ = self.mic_stream.pause();
        drop(self.mic_stream);
        drop(self.mic_tx.take());
        if let Some(t) = self.mic_thread.take() {
            let _ = t.join();
        }
        let _ = self.tee.kill();
        let _ = self.tee.wait();
        if let Some(t) = self.tee_thread.take() {
            let _ = t.join();
        }
        self.dir
    }
}
