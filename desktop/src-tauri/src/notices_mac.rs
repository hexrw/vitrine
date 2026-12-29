//! A Mac's notifications, through Apple's own interface for them (UserNotifications). The system
//! asks the person once whether Vitrine may notify, when the app asks it to (`ask`), and keeps the
//! answer in System Settings, Notifications.
use std::ptr::NonNull;
use std::sync::mpsc::channel;
use std::time::Duration;

use block2::{DynBlock, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{define_class, msg_send, AllocAnyThread, DefinedClass};
use objc2_foundation::{NSArray, NSBundle, NSError, NSSet, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent, UNNotification,
    UNNotificationAction, UNNotificationActionOptions, UNNotificationCategory,
    UNNotificationCategoryOptions, UNNotificationPresentationOptions, UNNotificationRequest,
    UNNotificationResponse, UNNotificationSettings, UNUserNotificationCenter,
    UNUserNotificationCenterDelegate,
};

use crate::notices::{Notice, Permission, Press, Pressed, Sender};

/// The two kinds of notice: one with Allow, Deny and Open, and one with no button, which a click
/// opens.
const ASK: &str = "ask";
const TELL: &str = "tell";

/// How long the system has to say how it stands to the app; one that says nothing counts as none.
const ANSWERS: Duration = Duration::from_secs(2);
/// How long the person has for the system's question. Answered later, it counts all the same: the
/// app looks at how things stand every few seconds.
const PERSON: Duration = Duration::from_secs(300);

/// The system's side. It holds nothing: the center is asked for each time, and may be from any
/// thread.
pub struct Center;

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
        center.setNotificationCategories(&NSSet::from_retained_slice(&[
            category(
                ASK,
                &[
                    // On a locked screen the computer is unlocked first.
                    (
                        "allow",
                        "Allow",
                        UNNotificationActionOptions::AuthenticationRequired,
                    ),
                    ("deny", "Deny", UNNotificationActionOptions::empty()),
                    ("open", "Open", UNNotificationActionOptions::Foreground),
                ],
            ),
            category(TELL, &[]),
        ]));
        let delegate = Delegate::new(pressed);
        center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        // The center does not keep it; the app has the one for as long as it runs.
        std::mem::forget(delegate);
        Some(Center)
    }
}

fn category(
    name: &str,
    actions: &[(&str, &str, UNNotificationActionOptions)],
) -> Retained<UNNotificationCategory> {
    let actions: Vec<_> = actions
        .iter()
        .map(|(name, title, options)| {
            UNNotificationAction::actionWithIdentifier_title_options(
                &NSString::from_str(name),
                &NSString::from_str(title),
                *options,
            )
        })
        .collect();
    UNNotificationCategory::categoryWithIdentifier_actions_intentIdentifiers_options(
        &NSString::from_str(name),
        &NSArray::from_retained_slice(&actions),
        &NSArray::new(),
        UNNotificationCategoryOptions::empty(),
    )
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
                UNAuthorizationOptions::Alert | UNAuthorizationOptions::Badge,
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
        let kind = if notice.answers { ASK } else { TELL };
        content.setCategoryIdentifier(&NSString::from_str(kind));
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
            done.call((
                UNNotificationPresentationOptions::Banner | UNNotificationPresentationOptions::List,
            ));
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
            (self.ivars().pressed)(key, press);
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
