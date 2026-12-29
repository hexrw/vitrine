//! A window's picture on a Mac, through ScreenCaptureKit's own picker. For what the person picks
//! there the system asks for no Screen Recording permission, as long as it is taken as a stream: so
//! this is a stream that ends with its first picture. `SCScreenshotManager` would ask for it.
//!
//! No crate of the app's has this framework, so its few classes are called by name.
use std::cell::RefCell;
use std::ptr::null_mut;
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;

use block2::{DynBlock, RcBlock};
use objc2::encode::{Encoding, RefEncode};
use objc2::rc::{Allocated, Retained};
use objc2::runtime::{AnyObject, NSObject, NSObjectProtocol};
use objc2::{class, define_class, extern_protocol, msg_send, AllocAnyThread, DefinedClass};
use objc2_foundation::{NSData, NSDictionary, NSError, NSRect, NSString};
use tauri::WebviewWindow;

use crate::capture::{size, Picked, PERSON};

/// `SCContentSharingPickerModeSingleWindow`, `SCShareableContentStyleWindow`,
/// `SCStreamOutputTypeScreen` and `NSBitmapImageFileTypePNG`.
const ONE_WINDOW: usize = 1;
const WINDOWS: isize = 1;
const SCREEN: isize = 0;
const PNG: usize = 4;

#[repr(C)]
struct SampleBuffer([u8; 0]);
// SAFETY: how the system names what a CMSampleBufferRef points to.
unsafe impl RefEncode for SampleBuffer {
    const ENCODING_REF: Encoding =
        Encoding::Pointer(&Encoding::Struct("opaqueCMSampleBuffer", &[]));
}
#[repr(C)]
struct ImageBuffer([u8; 0]);
// SAFETY: the same for a CVImageBufferRef.
unsafe impl RefEncode for ImageBuffer {
    const ENCODING_REF: Encoding = Encoding::Pointer(&Encoding::Struct("__CVBuffer", &[]));
}

#[link(name = "ScreenCaptureKit", kind = "framework")]
extern "C" {}
#[link(name = "CoreMedia", kind = "framework")]
extern "C" {
    fn CMSampleBufferGetImageBuffer(sample: *mut SampleBuffer) -> *mut ImageBuffer;
}

extern_protocol!(
    #[name = "SCContentSharingPickerObserver"]
    unsafe trait PickerObserver: NSObjectProtocol {}
);
extern_protocol!(
    #[name = "SCStreamOutput"]
    unsafe trait StreamOutput: NSObjectProtocol {}
);

struct Ivars {
    /// Taken with the first answer: there is one.
    say: Mutex<Option<Sender<Picked>>>,
    stream: Mutex<Option<Retained<AnyObject>>>,
}

define_class!(
    // SAFETY: NSObject asks nothing of its subclasses, and this one has no Drop.
    #[unsafe(super(NSObject))]
    #[name = "VitrineWindowPick"]
    #[ivars = Ivars]
    struct Pick;

    unsafe impl NSObjectProtocol for Pick {}

    unsafe impl PickerObserver for Pick {
        #[unsafe(method(contentSharingPicker:didUpdateWithFilter:forStream:))]
        fn picked(&self, _picker: &AnyObject, window: &AnyObject, _stream: Option<&AnyObject>) {
            self.start(window);
        }

        #[unsafe(method(contentSharingPicker:didCancelForStream:))]
        fn cancelled(&self, _picker: &AnyObject, _stream: Option<&AnyObject>) {
            self.say(Ok(None));
        }

        #[unsafe(method(contentSharingPickerStartDidFailWithError:))]
        fn failed(&self, error: &NSError) {
            self.say(Err(error.localizedDescription().to_string()));
        }
    }

    unsafe impl StreamOutput for Pick {
        #[unsafe(method(stream:didOutputSampleBuffer:ofType:))]
        fn frame(&self, _stream: &AnyObject, sample: *mut SampleBuffer, _type: isize) {
            // SAFETY: the system's own buffer, for the time of this call.
            let image = unsafe { CMSampleBufferGetImageBuffer(sample) };
            // One without a picture says that nothing changed yet.
            if !image.is_null() {
                self.say(png(image).map(Some));
            }
        }
    }
);

impl Pick {
    fn say(&self, picked: Picked) {
        if let Some(say) = self.ivars().say.lock().unwrap().take() {
            let _ = say.send(picked);
        }
    }

    /// Asks the system for pictures of what the person chose.
    fn start(&self, window: &AnyObject) {
        // SAFETY: the methods and types of ScreenCaptureKit's headers, SCStream.h.
        unsafe {
            let rect: NSRect = msg_send![window, contentRect];
            let scale: f32 = msg_send![window, pointPixelScale];
            let (width, height) = size(rect.size.width, rect.size.height, scale.into());
            let how: Retained<AnyObject> = msg_send![class!(SCStreamConfiguration), new];
            let _: () = msg_send![&*how, setWidth: width];
            let _: () = msg_send![&*how, setHeight: height];
            let _: () = msg_send![&*how, setShowsCursor: false];
            let stream: Allocated<AnyObject> = msg_send![class!(SCStream), alloc];
            let stream: Retained<AnyObject> = msg_send![
                stream,
                initWithFilter: window,
                configuration: &*how,
                delegate: None::<&AnyObject>
            ];
            let added: bool = msg_send![
                &*stream,
                addStreamOutput: self,
                type: SCREEN,
                sampleHandlerQueue: None::<&AnyObject>,
                error: null_mut::<*mut NSError>()
            ];
            if !added {
                return self.say(Err("macOS gave no picture of that window.".into()));
            }
            let say = Mutex::new(self.ivars().say.lock().unwrap().clone());
            let started = RcBlock::new(move |error: *mut NSError| {
                if let (Some(error), Some(say)) = (error.as_ref(), say.lock().unwrap().take()) {
                    let _ = say.send(Err(error.localizedDescription().to_string()));
                }
            });
            let _: () = msg_send![&*stream, startCaptureWithCompletionHandler: &*started];
            *self.ivars().stream.lock().unwrap() = Some(stream);
        }
    }
}

fn png(image: *mut ImageBuffer) -> Result<Vec<u8>, String> {
    // SAFETY: a living image buffer, and the types of CIImage.h and NSBitmapImageRep.h.
    let data: Option<Retained<NSData>> = unsafe {
        let image: Retained<AnyObject> = msg_send![class!(CIImage), imageWithCVImageBuffer: image];
        let bits: Allocated<AnyObject> = msg_send![class!(NSBitmapImageRep), alloc];
        let bits: Retained<AnyObject> = msg_send![bits, initWithCIImage: &*image];
        let nothing = NSDictionary::<NSString, AnyObject>::new();
        msg_send![&*bits, representationUsingType: PNG, properties: &*nothing]
    };
    let data = data.ok_or("macOS could not write the picture.")?;
    Ok(data.to_vec())
}

thread_local! {
    /// On the main thread: the picker does not keep who listens to it.
    static OPEN: RefCell<Option<Retained<Pick>>> = const { RefCell::new(None) };
}

fn open(say: Sender<Picked>) {
    let ivars = Ivars {
        say: Mutex::new(Some(say)),
        stream: Mutex::new(None),
    };
    // SAFETY: NSObject's own init, then the methods and types of SCContentSharingPicker.h.
    unsafe {
        let pick = Pick::alloc().set_ivars(ivars);
        let pick: Retained<Pick> = msg_send![super(pick), init];
        let picker: Retained<AnyObject> = msg_send![class!(SCContentSharingPicker), sharedPicker];
        let how: Retained<AnyObject> = msg_send![class!(SCContentSharingPickerConfiguration), new];
        let _: () = msg_send![&*how, setAllowedPickerModes: ONE_WINDOW];
        let _: () = msg_send![&*how, setAllowsChangingSelectedContent: false];
        let _: () = msg_send![&*picker, setDefaultConfiguration: &*how];
        let _: () = msg_send![&*picker, addObserver: &*pick];
        let _: () = msg_send![&*picker, setActive: true];
        let _: () = msg_send![&*picker, presentPickerUsingContentStyle: WINDOWS];
        OPEN.set(Some(pick));
    }
}

/// Ends the stream and takes Vitrine out of the system's menu of what is shared.
fn close() {
    let Some(pick) = OPEN.take() else { return };
    // SAFETY: as in `open` and `start`.
    unsafe {
        if let Some(stream) = pick.ivars().stream.lock().unwrap().take() {
            let nobody: Option<&DynBlock<dyn Fn(*mut NSError)>> = None;
            let _: () = msg_send![&*stream, stopCaptureWithCompletionHandler: nobody];
        }
        let picker: Retained<AnyObject> = msg_send![class!(SCContentSharingPicker), sharedPicker];
        let _: () = msg_send![&*picker, removeObserver: &*pick];
        let _: () = msg_send![&*picker, setActive: false];
    }
}

pub fn pick(window: &WebviewWindow) -> Picked {
    let (say, said) = channel();
    let opened = window.run_on_main_thread(move || open(say));
    opened.map_err(|error| error.to_string())?;
    // Nothing chosen in all that time is nothing chosen.
    let picked = said.recv_timeout(PERSON).unwrap_or(Ok(None));
    let _ = window.run_on_main_thread(close);
    picked
}
