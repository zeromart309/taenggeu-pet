#import <Foundation/Foundation.h>
#import <CoreAudio/CoreAudio.h>
#import <CoreAudio/AudioHardwareTapping.h>
#import <CoreAudio/CATapDescription.h>
#import <stdatomic.h>

// Single producer (HAL) and single consumer (Rust). Never allocate, wait or
// call into the webview from the real-time callback. Drop overflow on stalls.
enum { capacity = 32768 };
typedef struct {
    AudioObjectID tap, device;
    AudioDeviceIOProcID proc;
    atomic_uint write, read;
    float samples[capacity];
} Tap;

static OSStatus collect(AudioDeviceID device, const AudioTimeStamp *now,
    const AudioBufferList *input, const AudioTimeStamp *inTime,
    AudioBufferList *output, const AudioTimeStamp *outTime, void *context) {
    (void)device; (void)now; (void)inTime; (void)output; (void)outTime;
    Tap *t = context;
    if (!input || !input->mNumberBuffers) return noErr;
    const AudioBuffer *b = input->mBuffers;
    if (!b->mData || b->mNumberChannels != 1) return noErr;
    unsigned w = atomic_load(&t->write), r = atomic_load(&t->read);
    unsigned count = MIN(b->mDataByteSize / sizeof(float), capacity - (w - r));
    for (unsigned i = 0; i < count; ++i)
        t->samples[(w+i) % capacity] = ((float *)b->mData)[i];
    atomic_store(&t->write, w+count);
    return noErr;
}

unsigned beat_read(Tap *t, float *out, unsigned limit) {
    unsigned r = atomic_load(&t->read), w = atomic_load(&t->write);
    unsigned count = MIN(limit, w-r);
    for (unsigned i = 0; i < count; ++i) out[i] = t->samples[(r+i) % capacity];
    atomic_store(&t->read, r+count);
    return count;
}

void beat_close(Tap *t) {
    if (t->proc) {
        AudioDeviceStop(t->device, t->proc);
        AudioDeviceDestroyIOProcID(t->device, t->proc);
    }
    if (t->device) AudioHardwareDestroyAggregateDevice(t->device);
    if (@available(macOS 14.2, *)) {
        if (t->tap) AudioHardwareDestroyProcessTap(t->tap);
    }
    free(t);
}

Tap *beat_open(unsigned *rate, int *error) {
    *error = 1;
    if (@available(macOS 14.2, *)) {
        @autoreleasepool {
            *error = 3;
            Tap *t = calloc(1, sizeof(Tap));
            if (!t) return NULL;
            CATapDescription *desc = [[CATapDescription alloc] initMonoGlobalTapButExcludeProcesses:@[]];
            desc.privateTap = YES;
            desc.name = @"Taenggeu Beat";
            OSStatus status = AudioHardwareCreateProcessTap(desc, &t->tap);
            if (!status) {
                AudioObjectPropertyAddress address = { kAudioTapPropertyFormat,
                    kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain };
                AudioStreamBasicDescription fmt = {0};
                UInt32 size = sizeof(fmt);
                status = AudioObjectGetPropertyData(t->tap, &address, 0, NULL, &size, &fmt);
                if (!status && fmt.mFormatID == kAudioFormatLinearPCM &&
                    (fmt.mFormatFlags & kAudioFormatFlagIsFloat) && fmt.mBitsPerChannel == 32 &&
                    fmt.mChannelsPerFrame == 1 && fmt.mSampleRate >= 8000 && fmt.mSampleRate <= 384000) {
                    *rate = fmt.mSampleRate;
                    NSDictionary *spec = @{
                        @kAudioAggregateDeviceNameKey: desc.name,
                        @kAudioAggregateDeviceUIDKey: NSUUID.UUID.UUIDString,
                        @kAudioAggregateDeviceIsPrivateKey: @YES,
                        @kAudioAggregateDeviceTapAutoStartKey: @YES,
                        @kAudioAggregateDeviceTapListKey: @[@{ @kAudioSubTapUIDKey: desc.UUID.UUIDString }]
                    };
                    status = AudioHardwareCreateAggregateDevice((__bridge CFDictionaryRef)spec, &t->device);
                    if (!status) status = AudioDeviceCreateIOProcID(t->device, collect, t, &t->proc);
                    if (!status) status = AudioDeviceStart(t->device, t->proc);
                    if (!status) return t;
                }
            }
            if (status == kAudioDevicePermissionsError || status == 'perm') *error = 2;
            beat_close(t);
        }
    }
    return NULL;
}
