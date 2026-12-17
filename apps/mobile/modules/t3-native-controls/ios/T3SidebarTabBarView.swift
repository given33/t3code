import ExpoModulesCore
import UIKit

private final class WorkspaceTabBar: UITabBar {
  var onContentLayout: ((CGRect) -> Void)?

  override func layoutSubviews() {
    super.layoutSubviews()
    // iOS 26.6 doesn't copy item identifiers onto its tab buttons; the bar holds no other controls.
    let identified = tabButtons(in: self) { $0.accessibilityIdentifier?.hasPrefix("workspace-tab-") == true }
    let candidates = identified.isEmpty ? tabButtons(in: self) { _ in true } : identified
    // Pressing a tab adds a magnified copy of the row for the glass lens, without identifiers.
    // Sizing compose from it leaves compose enlarged until the bar lays out again.
    // The copy is many points larger; the tolerance only absorbs conversion rounding.
    let buttons = candidates.filter {
      let size = convert($0.bounds, from: $0).size
      return abs(size.width - $0.bounds.width) < 1 && abs(size.height - $0.bounds.height) < 1
    }
    let row = buttons.reduce(CGRect.null) { $0.union(convert($1.bounds, from: $1)) }
    if !row.isNull { onContentLayout?(row) }
  }

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    invalidateIntrinsicContentSize()
  }

  private func tabButtons(in view: UIView, matching match: (UIView) -> Bool) -> [UIView] {
    view.subviews.filter { !$0.isHidden }.flatMap { subview in
      if subview is UIControl, match(subview) { return [subview] }
      return tabButtons(in: subview, matching: match)
    }
  }
}

private final class WorkspaceCapsule: UIView {
  private let glass = UIVisualEffectView(effect: nil)
  private var tintView: UIView?
  private lazy var highlight = CAGradientLayer()
  private var lastAppearance: (dark: Bool, reduced: Bool)?
  var frosted = false {
    didSet {
      guard frosted != oldValue else { return }
      lastAppearance = nil
      refreshAppearance()
      setNeedsLayout()
    }
  }

  override init(frame: CGRect) {
    super.init(frame: frame)
    glass.isUserInteractionEnabled = false
    glass.clipsToBounds = true
    addSubview(glass)
    registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (view: WorkspaceCapsule, _: UITraitCollection) in
      view.refreshAppearance()
    }
    let tintView = UIView()
    tintView.isUserInteractionEnabled = false
    glass.contentView.addSubview(tintView)
    self.tintView = tintView
    highlight.actions = ["bounds": NSNull(), "position": NSNull(), "colors": NSNull()]
    tintView.layer.addSublayer(highlight)
    layer.shadowColor = UIColor.black.cgColor
    layer.shadowRadius = 12
    NotificationCenter.default.addObserver(
      self, selector: #selector(reduceTransparencyDidChange(_:)),
      name: UIAccessibility.reduceTransparencyStatusDidChangeNotification, object: nil
    )
  }

  required init?(coder: NSCoder) { nil }

  @objc private func reduceTransparencyDidChange(_ notification: Notification) {
    refreshAppearance()
  }

  func refreshAppearance() {
    let dark = traitCollection.userInterfaceStyle == .dark
    let reduced = UIAccessibility.isReduceTransparencyEnabled
    if let lastAppearance, lastAppearance == (dark, reduced) { return }
    lastAppearance = (dark, reduced)
    let outline = dark ? UIColor.white : UIColor.black
    guard let tintView else { return }
    #if compiler(>=6.2)
    if #available(iOS 26.0, *), !frosted {
      glass.effect = UIGlassEffect(style: .regular)
      tintView.isHidden = true
      glass.layer.borderColor = outline.withAlphaComponent(dark ? 0.16 : 0.10).cgColor
      layer.shadowOpacity = 0
      return
    }
    #endif
    tintView.isHidden = false
    glass.effect = reduced ? nil : UIBlurEffect(style: .systemUltraThinMaterial)
    highlight.isHidden = frosted && reduced
    layer.shadowOffset = CGSize(width: 0, height: frosted ? 3 : 4)
    layer.shadowRadius = frosted ? 6 : 12
    if frosted {
      tintView.backgroundColor = dark
        ? UIColor(white: 0.12, alpha: reduced ? 1 : 0.24)
        : UIColor.white.withAlphaComponent(reduced ? 1 : 0.12)
      highlight.colors = [
        UIColor.white.withAlphaComponent(dark ? 0.09 : 0.46).cgColor,
        UIColor.white.withAlphaComponent(0).cgColor,
        UIColor.white.withAlphaComponent(dark ? 0.02 : 0.16).cgColor,
      ]
      glass.layer.borderColor = UIColor.white.withAlphaComponent(dark ? 0.24 : 0.92).cgColor
      layer.shadowOpacity = dark ? 0.18 : 0.065
      return
    }
    tintView.backgroundColor = dark
      ? UIColor(white: 0.14, alpha: reduced ? 1.0 : 0.70)
      : (reduced ? UIColor.white : UIColor.white.withAlphaComponent(0.62))
    highlight.colors = [
      UIColor.white.withAlphaComponent(dark ? 0.16 : 0.90).cgColor,
      UIColor.white.withAlphaComponent(0).cgColor,
    ]
    glass.layer.borderColor = outline.withAlphaComponent(dark ? 0.18 : 0.11).cgColor
    layer.shadowOpacity = dark ? 0.34 : 0.12
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    glass.frame = bounds
    glass.layer.cornerRadius = bounds.height / 2
    glass.layer.borderWidth = frosted ? 1 : 0.75
    refreshAppearance()
    guard let tintView else { return }
    tintView.frame = glass.bounds
    highlight.frame = frosted ? glass.bounds : CGRect(x: 0, y: 0, width: bounds.width, height: 3)
    if layer.shadowPath?.boundingBoxOfPath != bounds {
      layer.shadowPath = UIBezierPath(roundedRect: bounds, cornerRadius: bounds.height / 2).cgPath
    }
  }
}

final class T3SidebarTabBarView: ExpoView, UITabBarDelegate {
  let onSelectionChange = EventDispatcher()
  let onCompose = EventDispatcher()
  private let tabBar = WorkspaceTabBar()
  private let composeButton = UIButton(type: .system)
  private let compactBar = WorkspaceCapsule(frame: .zero)
  private let compactCompose = WorkspaceCapsule(frame: .zero)
  private let compactItems = UIStackView()
  private lazy var tabBarTrailing = tabBar.trailingAnchor.constraint(equalTo: trailingAnchor)
  private var itemsByTab: [String: UITabBarItem] = [:]
  var tabs = ["threads", "pullRequests", "issues", "usage", "settings"] {
    didSet { if tabs != oldValue { updateItems() } }
  }
  var selectedTab = "threads" { didSet { updateSelection() } }
  var selectedColor: UIColor = .systemBlue { didSet { tabBar.tintColor = selectedColor; updateSelection() } }
  var frosted = false {
    didSet {
      compactBar.frosted = frosted
      compactCompose.frosted = frosted
    }
  }
  var compact = false {
    didSet {
      guard compact != oldValue else { return }
      tabBar.isHidden = compact
      compactBar.isHidden = !compact
      compactCompose.isHidden = !compact || !showsCompose
      configureCompose()
      updateItems()
      setNeedsLayout()
      tabBar.setNeedsLayout()
    }
  }
  var showsCompose = false {
    didSet {
      composeButton.isHidden = !showsCompose
      compactCompose.isHidden = !compact || !showsCompose
      tabBarTrailing.constant = showsCompose ? -74 : 0
      setNeedsLayout()
      // JS moves this view's edge by the same amount, so the bar keeps its frame and won't lay
      // itself out; compose is placed only from that layout.
      tabBar.setNeedsLayout()
    }
  }
  var composeLabel = "" {
    didSet { composeButton.accessibilityLabel = composeLabel }
  }
  var appearance = "light" {
    didSet {
      overrideUserInterfaceStyle = appearance == "dark" ? .dark : .light
      refreshAppearance()
    }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    tabBar.itemPositioning = .fill
    // iPad's regular bar uses a compressed inline row even with fill positioning.
    // This floating sidebar control needs the same full-size items as a phone bar.
    if #available(iOS 17.0, *) {
      tabBar.traitOverrides.horizontalSizeClass = .compact
    }
    tabBar.delegate = self
    tabBar.translatesAutoresizingMaskIntoConstraints = false
    addSubview(tabBar)
    NSLayoutConstraint.activate([
      tabBar.leadingAnchor.constraint(equalTo: leadingAnchor),
      tabBarTrailing,
      tabBar.bottomAnchor.constraint(equalTo: bottomAnchor),
    ])
    // UIKit's floating row changes with window geometry. Follow its laid-out items
    // instead of estimating their position from a second set of safe-area updates.
    tabBar.onContentLayout = { [weak self] frame in self?.layoutCompose(alongside: frame) }
    compactItems.distribution = .fillEqually
    compactBar.addSubview(compactItems)
    compactBar.isHidden = true
    compactCompose.isHidden = true
    addSubview(compactBar)
    addSubview(compactCompose)
    composeButton.addAction(UIAction { [weak self] _ in self?.onCompose() }, for: .touchUpInside)
    composeButton.isHidden = true
    addSubview(composeButton)
    registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (view: T3SidebarTabBarView, _: UITraitCollection) in
      view.updateSelection()
    }
    configureCompose()
    prepareItems()
    updateItems()
  }

  private func configureCompose() {
    var configuration: UIButton.Configuration
    if compact {
      configuration = .plain()
      configuration.contentInsets = .zero
    } else {
      configuration = .gray()
      #if compiler(>=6.2)
      if #available(iOS 26.0, *) { configuration = .glass() }
      #endif
    }
    configuration.cornerStyle = .capsule
    configuration.baseForegroundColor = .label
    configuration.image = tabIcon(UIImage(systemName: "square.and.pencil"))
    composeButton.configuration = configuration
  }

  private func prepareItems() {
    let iconBundle = Bundle(for: Self.self).url(forResource: "T3NativeControlIcons", withExtension: "bundle").flatMap(Bundle.init(url:))
    let pullRequestIcon = UIImage(named: "pull-request", in: iconBundle, compatibleWith: nil)?.withRenderingMode(.alwaysTemplate)
    let labels = [
      "threads": "Chats", "pullRequests": "PRs", "issues": "Issues", "workflows": "Workflows",
      "usage": "Usage", "settings": "Settings",
    ]
    let issueIcon = UIImage(named: "issue", in: iconBundle, compatibleWith: nil)?.withRenderingMode(.alwaysTemplate)
    let symbols = [
      "threads": "text.bubble", "workflows": "point.3.connected.trianglepath.dotted",
      "usage": "chart.bar.xaxis", "settings": "gearshape",
    ]
    for (tab, label) in labels {
      let icon = tab == "pullRequests" ? pullRequestIcon : tab == "issues" ? issueIcon : UIImage(systemName: symbols[tab] ?? "circle")
      let item = UITabBarItem(title: nil, image: tabIcon(icon), tag: 0)
      item.accessibilityLabel = label
      item.accessibilityIdentifier = "workspace-tab-\(tab)"
      if tab == "threads" { item.selectedImage = tabIcon(UIImage(systemName: "text.bubble.fill")) }
      itemsByTab[tab] = item
    }
  }

  private func updateItems() {
    tabBar.items = tabs.enumerated().compactMap { index, tab in
      guard let item = itemsByTab[tab] else { return nil }
      item.tag = index
      return item
    }
    for button in compactItems.arrangedSubviews { button.removeFromSuperview() }
    if compact {
      for item in tabBar.items ?? [] {
        let button = UIButton(type: .system)
        button.tag = item.tag
        button.accessibilityLabel = item.accessibilityLabel
        button.accessibilityIdentifier = item.accessibilityIdentifier
        button.addAction(UIAction { [weak self] _ in
          guard let self else { return }
          self.tabBar(self.tabBar, didSelect: item)
        }, for: .touchUpInside)
        compactItems.addArrangedSubview(button)
      }
      setNeedsLayout()
    }
    updateSelection()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard compact else { return }
    let size: CGFloat = 54
    let top = bounds.maxY - size - max(10, safeAreaInsets.bottom)
    compactBar.frame = CGRect(x: 0, y: top, width: max(0, bounds.width - (showsCompose ? size + 10 : 0)), height: size)
    compactItems.frame = compactBar.bounds.insetBy(dx: 4, dy: 4)
    compactCompose.frame = CGRect(x: bounds.maxX - size, y: top, width: size, height: size)
    composeButton.frame = compactCompose.frame
    compactItems.layoutIfNeeded()
    refreshAppearance()
  }

  private func layoutCompose(alongside frame: CGRect) {
    guard !compact, showsCompose, frame.height > 0 else { return }
    let row = convert(frame, from: tabBar)
    let size = row.height + 8
    composeButton.frame = CGRect(x: row.maxX + 16, y: row.midY - size / 2, width: size, height: size)
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    if showsCompose, let target = composeButton.hitTest(convert(point, to: composeButton), with: event) {
      return target
    }
    if compact { return compactItems.hitTest(convert(point, to: compactItems), with: event) }
    return tabBar.hitTest(convert(point, to: tabBar), with: event)
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    refreshAppearance()
  }

  private func refreshAppearance() {
    compactBar.refreshAppearance()
    compactCompose.refreshAppearance()
    updateSelection()
  }

  // Give symbols and bitmap assets the same image box; UIKit otherwise scales symbols independently.
  private func tabIcon(_ image: UIImage?) -> UIImage? {
    guard let image else { return nil }
    let canvas = CGSize(width: 28, height: 28)
    let scale = min(24 / image.size.width, 24 / image.size.height)
    let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
    return UIGraphicsImageRenderer(size: canvas).image { _ in
      image.draw(in: CGRect(x: (canvas.width - size.width) / 2, y: (canvas.height - size.height) / 2, width: size.width, height: size.height))
    }.withRenderingMode(.alwaysTemplate)
  }

  private func updateSelection() {
    let dark = traitCollection.userInterfaceStyle == .dark
    for case let button as UIButton in compactItems.arrangedSubviews {
      guard tabs.indices.contains(button.tag), let item = itemsByTab[tabs[button.tag]] else { continue }
      let active = tabs[button.tag] == selectedTab
      button.accessibilityTraits = active ? [.button, .selected] : [.button]
      button.tintColor = active ? selectedColor : .label
      button.layer.cornerRadius = 23
      if active {
        button.backgroundColor = UIColor.white.withAlphaComponent(dark ? 0.16 : 0.96)
        button.layer.borderWidth = 0.5
        button.layer.borderColor = dark
          ? UIColor.white.withAlphaComponent(0.14).cgColor
          : UIColor.black.withAlphaComponent(0.06).cgColor
        button.layer.masksToBounds = false
        button.layer.shadowColor = UIColor.black.cgColor
        button.layer.shadowOpacity = dark ? 0 : 0.08
        button.layer.shadowOffset = CGSize(width: 0, height: 2)
        button.layer.shadowRadius = 5
        if !button.bounds.isEmpty, button.layer.shadowPath?.boundingBoxOfPath != button.bounds {
          button.layer.shadowPath = UIBezierPath(roundedRect: button.bounds, cornerRadius: button.layer.cornerRadius).cgPath
        }
      } else {
        button.backgroundColor = .clear
        button.layer.borderWidth = 0
        button.layer.borderColor = nil
        button.layer.shadowOpacity = 0
        button.layer.shadowPath = nil
      }
      button.setImage(active ? (item.selectedImage ?? item.image) : item.image, for: .normal)
    }
    guard let item = itemsByTab[selectedTab], tabBar.items?.contains(item) == true else { return }
    guard tabBar.selectedItem !== item else { return }
    tabBar.selectedItem = item
  }

  func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
    guard tabs.indices.contains(item.tag) else { return }
    onSelectionChange(["tab": tabs[item.tag]])
  }
}
