import ExpoModulesCore
import UIKit

/// Animate in UIKit's keyboard transaction. A display-link callback delivered through
/// Fabric can miss a frame when the editor resigns focus and its accessory bar changes.
final class T3KeyboardViewport: ExpoView {
  var bottomReservation: CGFloat = 0 { didSet { if oldValue != bottomReservation { updatePosition() } } }
  var followsKeyboard = false { didSet { if oldValue != followsKeyboard { updatePosition() } } }
  private var keyboardFrame: CGRect?

  override func didMoveToWindow() {
    super.didMoveToWindow()
    let center = NotificationCenter.default
    center.removeObserver(self, name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
    center.removeObserver(self, name: UIScene.didActivateNotification, object: nil)
    keyboardFrame = nil
    if let window {
      center.addObserver(self, selector: #selector(keyboardChanged),
                         name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
      if let scene = window.windowScene {
        center.addObserver(self, selector: #selector(sceneDidActivate),
                           name: UIScene.didActivateNotification, object: scene)
      }
    }
    updatePosition()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    updatePosition()
  }

  @objc private func sceneDidActivate(_ note: Notification) {
    // A suspended scene may miss the closing frame. Read its own live guide again.
    keyboardFrame = nil
    updatePosition()
    setNeedsLayout()
  }

  @objc private func keyboardChanged(_ note: Notification) {
    guard let window, let info = note.userInfo,
          let frame = info[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
    if let screen = note.object as? UIScreen, screen !== window.screen { return }
    keyboardFrame = frame
    let duration = (info[UIResponder.keyboardAnimationDurationUserInfoKey] as? NSNumber)?.doubleValue ?? 0
    let curve = (info[UIResponder.keyboardAnimationCurveUserInfoKey] as? NSNumber)?.uintValue ?? 0
    UIView.animate(withDuration: duration, delay: 0,
                   options: [.beginFromCurrentState, .allowUserInteraction, .init(rawValue: curve << 16)]) {
      self.updatePosition()
    }
  }

  private func updatePosition() {
    var lift: CGFloat = 0
    if followsKeyboard, let window, let superview, bounds.height > 0 {
      let keyboard = keyboardFrame.map { window.convert($0, from: window.screen.coordinateSpace) }
        ?? window.keyboardLayoutGuide.layoutFrame
      // A floating keyboard can span a narrow iPad window. Match keyboard-controller's
      // screen-width check for notifications; UIKit's guide already ignores undocked keyboards.
      let docked = keyboardFrame.map { $0.width.rounded() >= window.screen.bounds.width.rounded() } ?? true
      // Measure from the untransformed parent so a
      // second layout pass cannot feed the previous lift back into the result.
      let bottom = superview.convert(CGPoint(x: center.x, y: center.y + bounds.height / 2), to: window)
      if docked, keyboard.maxY >= window.bounds.maxY - 0.5,
         keyboard.minX <= bottom.x, bottom.x <= keyboard.maxX {
        lift = max(0, bottom.y - keyboard.minY - bottomReservation)
      }
    }
    let target = CGAffineTransform(translationX: 0, y: -lift)
    if transform != target { transform = target }
  }
}

/// Reports geometry in the observing view's coordinate space, including system
/// reservations that safe-area rectangles cannot represent, such as the fold.
final class T3LayoutMetricsView: ExpoView {
  let onMetricsChange = EventDispatcher()
  private var lastMetrics: NSDictionary?
  private var hasHinge: Bool? = false

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
    registerForTraitChanges([UITraitHorizontalSizeClass.self, UITraitVerticalSizeClass.self]) { (view: T3LayoutMetricsView, _: UITraitCollection) in
      view.publishMetrics()
    }
    // The hinge and vertical-bar APIs ship in the iOS 27.1 SDK, whose UIKit is 9127.0.85.
    // Xcode 27.0 has Swift 6.4 but the 27.0 SDK (UIKit 9127.0.84), so gate on the SDK.
    #if canImport(UIKit, _version: 9127.0.85)
    if #available(iOS 27.1, *) {
      hasHinge = nil
      addInteraction(UIHingeInteraction { [weak self] _, update in
        guard let self, self.window != nil else { return }
        // Capability survives temporary detachment and does not follow the hinge angle.
        let hasHinge = self.hasHinge == true || update.hinge != nil
        guard self.hasHinge != hasHinge else { return }
        self.hasHinge = hasHinge
        self.publishMetrics()
      })
      registerForTraitChanges(UITraitCollection.systemTraitsAffectingVerticalBarEdge) { (view: T3LayoutMetricsView, _: UITraitCollection) in
        view.publishMetrics()
      }
    }
    #endif
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    lastMetrics = nil
    assumeNoHingeIfSilent()
    publishMetrics()
  }

  /// UIKit only sends hinge updates on devices that have a hinge. Without this,
  /// an ordinary iPhone never publishes and the navigator never attaches.
  private func assumeNoHingeIfSilent() {
    guard window != nil, hasHinge == nil else { return }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
      guard let self, self.window != nil, self.hasHinge == nil else { return }
      self.hasHinge = false
      self.publishMetrics()
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    publishMetrics()
  }

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    publishMetrics()
  }

  private func publishMetrics() {
    guard let window, bounds.width > 0, bounds.height > 0, let hasHinge else { return }
    if hasHinge {
      T3WorkspaceOrientationSubscriber.allowHingeOrientations(in: window)
    }
    var verticalBarEdge = "none"
    var regions: [[String: Any]] = []
    var bottomBarInset: CGFloat?
    #if canImport(UIKit, _version: 9127.0.85)
    if #available(iOS 27.1, *) {
      let rtl = effectiveUserInterfaceLayoutDirection == .rightToLeft
      switch traitCollection.verticalBarEdge {
      case .leading: verticalBarEdge = rtl ? "right" : "left"
      case .trailing: verticalBarEdge = rtl ? "left" : "right"
      default: break
      }
      // Where UIKit floats a bar as tall as the app's bottom controls, level with its tab bar.
      bottomBarInset = edgeInsets(for: .bar(onEdge: UIRectEdge.bottom, extent: 48)).bottom
      for kind in [UIView.ReservedRegion.Kind.division, .occlusion] {
        for region in reservedRegions(kind: kind) where region.isActive {
          let frame = region.frame.intersection(bounds)
          guard !frame.isNull, !frame.isEmpty else { continue }
          regions.append([
            "kind": kind == .division ? "division" : "occlusion",
            "x": frame.minX, "y": frame.minY,
            "width": frame.width, "height": frame.height,
          ])
        }
      }
    }
    #endif
    var metrics: [String: Any] = [
      "width": bounds.width, "height": bounds.height,
      "hasHinge": hasHinge,
      "horizontalSizeClass": traitCollection.horizontalSizeClass == .regular ? "regular" : "compact",
      "verticalBarEdge": verticalBarEdge,
      "safeArea": [
        "top": safeAreaInsets.top, "bottom": safeAreaInsets.bottom,
        "left": safeAreaInsets.left, "right": safeAreaInsets.right,
      ],
      "reservedRegions": regions,
    ]
    metrics["bottomBarInset"] = bottomBarInset
    let next = metrics as NSDictionary
    guard lastMetrics?.isEqual(next) != true else { return }
    lastMetrics = next
    onMetricsChange(metrics)
  }
}
