import ExpoModulesCore
import UIKit

public final class T3WorkspaceOrientationSubscriber: ExpoAppDelegateSubscriber {
  private static let hingeWindows = NSHashTable<UIWindow>.weakObjects()

  static func allowHingeOrientations(in window: UIWindow) {
    guard !hingeWindows.contains(window) else { return }
    hingeWindows.add(window)
    window.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
  }

  public func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
    // A subscriber is process-wide. In Brownfield mode UIKit and the Magpie view
    // controller hierarchy own orientation, including all non-session tabs. The
    // embedded session adds no orientation restriction (nor a geometry request).
    if Bundle.main.bundleIdentifier == "app.magpieomni.remote" {
      let key = UIDevice.current.userInterfaceIdiom == .pad
        ? "UISupportedInterfaceOrientations~ipad" : "UISupportedInterfaceOrientations"
      let configured = Bundle.main.object(forInfoDictionaryKey: key) as? [String] ?? []
      let masks: [String: UIInterfaceOrientationMask] = [
        "UIInterfaceOrientationPortrait": .portrait,
        "UIInterfaceOrientationPortraitUpsideDown": .portraitUpsideDown,
        "UIInterfaceOrientationLandscapeLeft": .landscapeLeft,
        "UIInterfaceOrientationLandscapeRight": .landscapeRight
      ]
      let mask = configured.reduce(into: UIInterfaceOrientationMask()) { result, name in
        if let orientation = masks[name] { result.formUnion(orientation) }
      }
      return mask.isEmpty ? .all : mask
    }
    if UIDevice.current.userInterfaceIdiom == .pad {
      let orientations = Bundle.main.object(forInfoDictionaryKey: "UISupportedInterfaceOrientations~ipad") as? [String] ?? []
      return orientations == ["UIInterfaceOrientationPortrait"] ? .portrait : .all
    }
    return window.map { Self.hingeWindows.contains($0) } == true ? .allButUpsideDown : .portrait
  }
}
