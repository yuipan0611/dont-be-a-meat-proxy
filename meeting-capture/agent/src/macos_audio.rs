//! macOS：用 Core Audio 查「哪些程式正在用麥克風」。
//!
//! macOS 14 起，系統物件有 `kAudioHardwarePropertyProcessObjectList`，
//! 每個 process 物件有 `kAudioProcessPropertyIsRunningInput`（正在錄音）、
//! `kAudioProcessPropertyBundleID`、`kAudioProcessPropertyPID`。
//! 只讀屬性，不開麥克風、不聽內容，也不需要麥克風權限。

use std::ffi::c_void;
use std::mem::size_of;
use std::ptr::NonNull;

use objc2_core_audio::{
    kAudioHardwarePropertyProcessObjectList, kAudioObjectPropertyElementMain, kAudioObjectPropertyScopeGlobal,
    kAudioObjectSystemObject, kAudioProcessPropertyBundleID, kAudioProcessPropertyIsRunningInput,
    kAudioProcessPropertyPID, AudioObjectGetPropertyData, AudioObjectGetPropertyDataSize, AudioObjectID,
    AudioObjectPropertyAddress, AudioObjectPropertySelector,
};
use objc2_core_foundation::{CFRetained, CFString};

/// 一個正在用麥克風的程式。
#[derive(Debug, Clone)]
pub struct MicUser {
    pub pid: i32,
    pub bundle_id: String,
}

fn address(selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress {
        mSelector: selector,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain,
    }
}

fn read<T: Copy + Default>(object: AudioObjectID, selector: AudioObjectPropertySelector) -> Option<T> {
    let mut value = T::default();
    let mut size = size_of::<T>() as u32;
    let mut addr = address(selector);
    let status = unsafe {
        AudioObjectGetPropertyData(
            object,
            NonNull::from(&mut addr),
            0,
            std::ptr::null(),
            NonNull::from(&mut size),
            NonNull::from(&mut value).cast::<c_void>(),
        )
    };
    (status == 0 && size as usize == size_of::<T>()).then_some(value)
}

fn read_ids(object: AudioObjectID, selector: AudioObjectPropertySelector) -> Result<Vec<AudioObjectID>, String> {
    let mut addr = address(selector);
    let mut size: u32 = 0;
    let status = unsafe {
        AudioObjectGetPropertyDataSize(object, NonNull::from(&mut addr), 0, std::ptr::null(), NonNull::from(&mut size))
    };
    if status != 0 {
        return Err(format!("讀取程式清單大小失敗（status {status}）；需要 macOS 14 以上"));
    }
    let mut ids = vec![0 as AudioObjectID; size as usize / size_of::<AudioObjectID>()];
    if ids.is_empty() {
        return Ok(ids);
    }
    let status = unsafe {
        AudioObjectGetPropertyData(
            object,
            NonNull::from(&mut addr),
            0,
            std::ptr::null(),
            NonNull::from(&mut size),
            NonNull::new(ids.as_mut_ptr().cast::<c_void>()).expect("非空的 Vec 指標"),
        )
    };
    if status != 0 {
        return Err(format!("讀取程式清單失敗（status {status}）"));
    }
    ids.truncate(size as usize / size_of::<AudioObjectID>());
    Ok(ids)
}

fn read_string(object: AudioObjectID, selector: AudioObjectPropertySelector) -> Option<String> {
    let mut raw: *const CFString = std::ptr::null();
    let mut size = size_of::<*const CFString>() as u32;
    let mut addr = address(selector);
    let status = unsafe {
        AudioObjectGetPropertyData(
            object,
            NonNull::from(&mut addr),
            0,
            std::ptr::null(),
            NonNull::from(&mut size),
            NonNull::from(&mut raw).cast::<c_void>(),
        )
    };
    if status != 0 {
        return None;
    }
    // 這個屬性回傳的是 +1 retained 的 CFString，交給 CFRetained 負責釋放。
    let ptr = NonNull::new(raw.cast_mut())?;
    let s = unsafe { CFRetained::from_raw(ptr) }.to_string();
    (!s.is_empty()).then_some(s)
}

/// 此刻正在用麥克風的程式（不含本工具自己）。
pub fn mic_users() -> Result<Vec<MicUser>, String> {
    let own_pid = std::process::id() as i32;
    let mut users = Vec::new();
    for process in read_ids(kAudioObjectSystemObject as AudioObjectID, kAudioHardwarePropertyProcessObjectList)? {
        if read::<u32>(process, kAudioProcessPropertyIsRunningInput).unwrap_or(0) == 0 {
            continue;
        }
        let Some(pid) = read::<i32>(process, kAudioProcessPropertyPID) else { continue };
        if pid == own_pid {
            continue;
        }
        let bundle_id = read_string(process, kAudioProcessPropertyBundleID).unwrap_or_default();
        users.push(MicUser { pid, bundle_id });
    }
    Ok(users)
}
