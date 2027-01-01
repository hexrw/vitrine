//! A Mac's notifications, through Apple's own interface for them (UserNotifications). The system
//! asks the person once whether Vitrine may notify, when the app asks it to (`ask`), and keeps the
//! answer in System Settings, Notifications.
use std::path::Path;
use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::channel;
use std::sync::Mutex;
use std::time::Duration;

use block2::{DynBlock, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{define_class, msg_send, AllocAnyThread, DefinedClass};
use objc2_foundation::{NSArray, NSBundle, NSError, NSSet, NSString, NSURL};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent, UNNotification,
    UNNotificationAction, UNNotificationActionOptions, UNNotificationAttachment,
    UNNotificationCategory, UNNotificationCategoryOptions, UNNotificationPresentationOptions,
    UNNotificationRequest, UNNotificationResponse, UNNotificationSettings, UNNotificationSound,
    UNTextInputNotificationAction, UNTextInputNotificationResponse, UNUserNotificationCenter,
    UNUserNotificationCenterDelegate,
};

use crate::notices::{Notice, Permission, Press, Pressed, Sender};
use crate::waiting::Action;

/// The two kinds of notice: one with Allow, Deny and Open, and one with no button, which a click
/// opens.
const ASK: &str = "ask";
const TELL: &str = "tell";

/// How long the system has to say how it stands to the app; one that says nothing counts as none.
const ANSWERS: Duration = Duration::from_secs(2);
/// How long the person has for the system's question. Answered later, it counts all the same: the
/// app looks at how things stand every few seconds.
const PERSON: Duration = Duration::from_secs(300);

/// How many sets of buttons the system is told of at once. A notice whose set is no longer among
/// them has lost its buttons, and a click still opens it.
const SETS: usize = 20;

/// The system's side. The center is asked for each time, and may be from any thread.
pub struct Center {
    /// The sets of buttons of the server's notices, the newest last. The system knows a notice's
    /// buttons by the name of a set it was told of before.
    sets: Mutex<Vec<(String, Vec<Action>)>>,
    /// Whether the system was asked to let the app make a sound.
    sounds: AtomicBool,
}

impl Center {
    /// None for a program that is no app in a bundle, such as a debug build started by its path: the
    /// system ends one that asks for its notifications.
    pub fn new(pressed: Pressed) -> Option<Self> {
        let bundle = NSBundle::mainBundle();
        let app = bundle.bundlePath().to_string().ends_with(".app");
        if !app || bundle.bundleIdentifier().is_none() {
            return None;
        }
        let center = UNUserNotificationCenter::currentNotificationCenter();
        tell_sets(&[]);
        let delegate = Delegate::new(pressed);
        center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        // The center does not keep it; the app has the one for as long as it runs.
        std::mem::forget(delegate);
        Some(Center {
            sets: Mutex::default(),
            sounds: AtomicBool::new(false),
        })
    }

    /// Somebody who let the app notify before it had a sound was never asked about one. Asked again,
    /// the system adds it and shows no question.
    fn allow_sound(&self) {
        if self.sounds.swap(true, Ordering::SeqCst) {
            return;
        }
        let done = RcBlock::new(|_allowed: Bool, _error: *mut NSError| {});
        UNUserNotificationCenter::currentNotificationCenter()
            .requestAuthorizationWithOptions_completionHandler(
                UNAuthorizationOptions::Alert
                    | UNAuthorizationOptions::Badge
                    | UNAuthorizationOptions::Sound,
                &done,
            );
    }

    /// The name of the set with these buttons and Open, which the system is told of when it is new.
    fn set_of(&self, buttons: &[Action]) -> String {
        let named = buttons
            .iter()
            .map(|button| format!("{}={}", button.id, button.label));
        let name = format!("made:{}", named.collect::<Vec<_>>().join(";"));
        let mut sets = self.sets.lock().unwrap();
        if !sets.iter().any(|(known, _)| *known == name) {
            sets.push((name.clone(), buttons.to_vec()));
            if sets.len() > SETS {
                sets.remove(0);
            }
            tell_sets(&sets);
        }
        name
    }
}

/// Tells the system every set of buttons a notice may have: it keeps the last it was told.
fn tell_sets(made: &[(String, Vec<Action>)]) {
    let button = |id: &str, label: &str| Action {
        id: id.into(),
        label: label.into(),
    };
    let mut all = vec![
        category(
            ASK,
            &[button("allow", "Allow"), button("deny", "Deny"), open()],
        ),
        category(TELL, &[]),
    ];
    for (name, buttons) in made {
        let mut buttons = buttons.clone();
        buttons.push(open());
        all.push(category(name, &buttons));
    }
    UNUserNotificationCenter::currentNotificationCenter()
        .setNotificationCategories(&NSSet::from_retained_slice(&all));
}

fn open() -> Action {
    Action {
        id: "open".into(),
        label: "Open".into(),
    }
}

fn category(name: &str, actions: &[Action]) -> Retained<UNNotificationCategory> {
    let actions: Vec<_> = actions.iter().map(button).collect();
    UNNotificationCategory::categoryWithIdentifier_actions_intentIdentifiers_options(
        &NSString::from_str(name),
        &NSArray::from_retained_slice(&actions),
        &NSArray::new(),
        UNNotificationCategoryOptions::empty(),
    )
}

fn button(action: &Action) -> Retained<UNNotificationAction> {
    let (id, label) = (
        NSString::from_str(&action.id),
        NSString::from_str(&action.label),
    );
    let options = match action.id.as_str() {
        "open" => UNNotificationActionOptions::Foreground,
        "deny" => UNNotificationActionOptions::empty(),
        // On a locked screen the computer is unlocked first.
        _ => UNNotificationActionOptions::AuthenticationRequired,
    };
    if action.id == "reply" {
        let (send, hint) = (
            NSString::from_str("Send"),
            NSString::from_str("Your answer"),
        );
        return Retained::into_super(
            UNTextInputNotificationAction::actionWithIdentifier_title_options_textInputButtonTitle_textInputPlaceholder(
                &id, &label, options, &send, &hint,
            ),
        );
    }
    UNNotificationAction::actionWithIdentifier_title_options(&id, &label, options)
}

/// The picture at the notice's side. The system moves the file into a store of its own.
fn attachment(file: &Path) -> Option<Retained<UNNotificationAttachment>> {
    let url = NSURL::fileURLWithPath(&NSString::from_str(file.to_str()?));
    // SAFETY: no options are given.
    unsafe {
        UNNotificationAttachment::attachmentWithIdentifier_URL_options_error(
            &NSString::from_str("picture"),
            &url,
            None,
        )
    }
    .ok()
}

impl Sender for Center {
    fn permission(&self) -> Permission {
        let (say, said) = channel();
        let answer = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
            // SAFETY: the system hands over its settings for the time of this call.
            let _ = say.send(unsafe { settings.as_ref() }.authorizationStatus());
        });
        UNUserNotificationCenter::currentNotificationCenter()
            .getNotificationSettingsWithCompletionHandler(&answer);
        match said.recv_timeout(ANSWERS) {
            Ok(UNAuthorizationStatus::NotDetermined) => Permission::NotAsked,
            Ok(UNAuthorizationStatus::Denied) => Permission::Denied,
            Ok(_) => Permission::Allowed,
            Err(_) => Permission::None,
        }
    }

    /// A press comes by the system's own call to the delegate below and in no other way. Another
    /// program could click the button only where the person let it control the computer.
    fn by_hand(&self) -> bool {
        true
    }

    fn ask(&self) -> Permission {
        let (say, said) = channel();
        let answer = RcBlock::new(move |_allowed: Bool, _error: *mut NSError| {
            let _ = say.send(());
        });
        // The badge too: with notifications of its own, an app's number in the Dock is one of the
        // things their settings turn on and off.
        UNUserNotificationCenter::currentNotificationCenter()
            .requestAuthorizationWithOptions_completionHandler(
                UNAuthorizationOptions::Alert
                    | UNAuthorizationOptions::Badge
                    | UNAuthorizationOptions::Sound,
                &answer,
            );
        let _ = said.recv_timeout(PERSON);
        self.permission()
    }

    fn show(&self, notice: &Notice) {
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(&notice.title));
        if let Some(project) = &notice.project {
            content.setSubtitle(&NSString::from_str(project));
        }
        content.setBody(&NSString::from_str(&notice.body));
        let kind = match (notice.made, notice.answers) {
            (true, _) => self.set_of(&notice.buttons),
            (false, true) => ASK.into(),
            (false, false) => TELL.into(),
        };
        content.setCategoryIdentifier(&NSString::from_str(&kind));
        if let Some(group) = &notice.group {
            content.setThreadIdentifier(&NSString::from_str(group));
        }
        if let Some(picture) = notice.file.as_deref().and_then(attachment) {
            content.setAttachments(&NSArray::from_retained_slice(&[picture]));
        }
        if notice.sound {
            self.allow_sound();
            content.setSound(Some(&UNNotificationSound::defaultSound()));
        }
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSString::from_str(&notice.key),
            &content,
            None,
        );
        UNUserNotificationCenter::currentNotificationCenter()
            .addNotificationRequest_withCompletionHandler(&request, None);
    }

    fn withdraw(&self, key: &str) {
        let keys = NSArray::from_retained_slice(&[NSString::from_str(key)]);
        let center = UNUserNotificationCenter::currentNotificationCenter();
        center.removePendingNotificationRequestsWithIdentifiers(&keys);
        center.removeDeliveredNotificationsWithIdentifiers(&keys);
    }

    fn clear(&self) {
        let center = UNUserNotificationCenter::currentNotificationCenter();
        center.removeAllPendingNotificationRequests();
        center.removeAllDeliveredNotifications();
    }
}

struct Ivars {
    pressed: Pressed,
}

define_class!(
    // SAFETY: NSObject asks nothing of its subclasses, and this one has no Drop.
    #[unsafe(super(NSObject))]
    #[name = "VitrineNotices"]
    #[ivars = Ivars]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}

    unsafe impl UNUserNotificationCenterDelegate for Delegate {
        // With the app in front too: its window may show another page.
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn will_present(
            &self,
            _center: &UNUserNotificationCenter,
            _notification: &UNNotification,
            done: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
        ) {
            done.call((UNNotificationPresentationOptions::Banner
                | UNNotificationPresentationOptions::List
                | UNNotificationPresentationOptions::Sound,));
        }

        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn did_receive(
            &self,
            _center: &UNUserNotificationCenter,
            response: &UNNotificationResponse,
            done: &DynBlock<dyn Fn()>,
        ) {
            let key = response.notification().request().identifier().to_string();
            // Any other name is the system's own for a click on the notice itself.
            let press = Press::of(&response.actionIdentifier().to_string()).unwrap_or(Press::Open);
            let typed = response
                .downcast_ref::<UNTextInputNotificationResponse>()
                .map(|reply| reply.userText().to_string());
            (self.ivars().pressed)(key, press, typed);
            done.call(());
        }
    }
);

impl Delegate {
    fn new(pressed: Pressed) -> Retained<Self> {
        let this = Self::alloc().set_ivars(Ivars { pressed });
        // SAFETY: NSObject's own init.
        unsafe { msg_send![super(this), init] }
    }
}
