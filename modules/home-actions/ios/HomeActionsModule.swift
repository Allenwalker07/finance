import ExpoModulesCore

public class HomeActionsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("HomeActions")

    Events("onHomeAction")

    /// Returns the pending quick action's type once, then nil.
    Function("takePending") { () -> String? in
      let type = PendingHomeAction.type
      PendingHomeAction.type = nil
      return type
    }

    OnStartObserving {
      NotificationCenter.default.addObserver(self, selector: #selector(self.didChoose), name: homeActionNotification, object: nil)
    }

    OnStopObserving {
      NotificationCenter.default.removeObserver(self, name: homeActionNotification, object: nil)
    }
  }

  @objc
  func didChoose() {
    sendEvent("onHomeAction", [:])
  }
}
