use super::{Analyzer, Status};
use std::time::{Duration, Instant};
use windows::{
    core::Result,
    Win32::{Media::Audio::*, System::Com::*},
};

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}

pub struct Stream {
    capture: IAudioCaptureClient,
    client: IAudioClient,
    devices: IMMDeviceEnumerator,
    endpoint: String,
    checked: Instant,
    // COM must outlive all interface releases.
    _apartment: Apartment,
}

fn id(device: &IMMDevice) -> Result<String> {
    unsafe {
        let ptr = device.GetId()?;
        let value = ptr.to_string();
        CoTaskMemFree(Some(ptr.0.cast()));
        Ok(value?)
    }
}

impl Stream {
    pub fn open() -> std::result::Result<Self, Status> {
        Self::connect().map_err(|_| "unavailable")
    }
    fn connect() -> Result<Self> {
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
            let apartment = Apartment;
            let devices: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let device = devices.GetDefaultAudioEndpoint(eRender, eMultimedia)?;
            let endpoint = id(&device)?;
            let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
            // Ask the shared engine to convert the endpoint mix to stereo float.
            let format = WAVEFORMATEX {
                wFormatTag: 3,
                nChannels: 2,
                nSamplesPerSec: 48000,
                nAvgBytesPerSec: 384000,
                nBlockAlign: 8,
                wBitsPerSample: 32,
                cbSize: 0,
            };
            client.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM,
                2_000_000,
                0,
                &format,
                None,
            )?;
            let capture = client.GetService()?;
            client.Start()?;
            Ok(Self {
                capture,
                client,
                devices,
                endpoint,
                checked: Instant::now(),
                _apartment: apartment,
            })
        }
    }
    pub fn rate(&self) -> u32 {
        48000
    }
    pub fn read(&mut self, a: &mut Analyzer) -> Result<()> {
        unsafe {
            if self.checked.elapsed() >= Duration::from_secs(2) {
                self.checked = Instant::now();
                if id(&self.devices.GetDefaultAudioEndpoint(eRender, eMultimedia)?)?
                    != self.endpoint
                {
                    return Err(windows::core::Error::from_hresult(
                        AUDCLNT_E_DEVICE_INVALIDATED,
                    ));
                }
            }
            let mut mono = [0.; 1024];
            while self.capture.GetNextPacketSize()? > 0 {
                let (mut data, mut frames, mut flags) = (std::ptr::null_mut(), 0, 0);
                self.capture
                    .GetBuffer(&mut data, &mut frames, &mut flags, None, None)?;
                if frames == 0 {
                    break;
                }
                let silent = flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 || data.is_null();
                for start in (0..frames as usize).step_by(mono.len()) {
                    let n = (frames as usize - start).min(mono.len());
                    if silent {
                        mono[..n].fill(0.);
                    } else {
                        let samples =
                            std::slice::from_raw_parts(data.cast::<f32>().add(start * 2), n * 2);
                        for (v, pair) in mono.iter_mut().zip(samples.chunks_exact(2)) {
                            *v = (pair[0] + pair[1]) * 0.5;
                        }
                    }
                    a.feed(&mono[..n]);
                }
                self.capture.ReleaseBuffer(frames)?;
            }
        }
        Ok(())
    }
}
impl Drop for Stream {
    fn drop(&mut self) {
        unsafe {
            let _ = self.client.Stop();
        }
    }
}
