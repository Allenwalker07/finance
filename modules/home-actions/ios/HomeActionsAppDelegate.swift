import ExpoModulesCore
import UIKit

/// The quick action chosen on the Home Screen, waiting for JavaScript to take it.
///
/// With the UIScene life cycle, a quick action that cold-starts the app reaches
/// `application(_:performActionFor:)` (forwarded by ExpoAppSceneDelegate) before any JavaScript
/// runs, so it can't be delivered as an event. It's stored here and taken once JS is ready; while
/// the app is running, an event tells JS to take it straight away.
enum PendingHomeAction {
  static var type: String?
}

let homeActionNotification = Notification.Name("HomeActionsDidChoose")

public class HomeActionsAppDelegate: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    performActionFor shortcutItem: UIApplicationShortcutItem,
    completionHandler: @escaping (Bool) -> Void
  ) {
    PendingHomeAction.type = shortcutItem.type
    NotificationCenter.default.post(name: homeActionNotification, object: nil)
    completionHandler(true)
  }
}
