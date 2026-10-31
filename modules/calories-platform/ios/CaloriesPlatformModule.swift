import ExpoModulesCore
import Foundation
import UIKit

// The native tab controller draws above our persistent React panes. Let taps
// outside the bar reach those panes without replacing UIKit's glass material.
final class CaloriesTabOverlayView: ExpoView {
  var passthroughContent = false
  var dialogMaterial = false { didSet { updateDialogMaterial() } }
  var dialogDark = false {
    didSet {
      overrideUserInterfaceStyle = dialogDark ? .dark : .light
      updateDialogMaterial()
    }
  }
  var dialogRadius: CGFloat = 16 {
    didSet { materialView?.layer.cornerRadius = dialogRadius }
  }
  private var materialView: UIVisualEffectView?
  private var transparencyObserver: NSObjectProtocol?

  private func updateDialogMaterial() {
    guard dialogMaterial else { return }
    if materialView == nil {
      let material = UIVisualEffectView(effect: nil)
      material.frame = bounds
      material.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      material.isUserInteractionEnabled = false
      material.accessibilityElementsHidden = true
      material.clipsToBounds = true
      material.layer.cornerRadius = dialogRadius
      insertSubview(material, at: 0)
      materialView = material
      transparencyObserver = NotificationCenter.default.addObserver(
        forName: UIAccessibility.reduceTransparencyStatusDidChangeNotification,
        object: nil, queue: .main
      ) { [weak self] _ in self?.updateDialogMaterial() }
    }
    if UIAccessibility.isReduceTransparencyEnabled {
      materialView?.effect = nil
      materialView?.backgroundColor = .secondarySystemBackground
    } else {
      materialView?.backgroundColor = .clear
      if #available(iOS 26.0, *) {
        materialView?.effect = UIGlassEffect(style: .regular)
      } else {
        materialView?.effect = UIBlurEffect(style: .systemMaterial)
      }
    }
  }

  deinit {
    if let observer = transparencyObserver { NotificationCenter.default.removeObserver(observer) }
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    let hit = super.hitTest(point, with: event)
    guard passthroughContent else { return hit }
    var ancestor = hit
    while let view = ancestor, view !== self {
      if view is UITabBar { return hit }
      ancestor = view.superview
    }
    return nil
  }
}

public class CaloriesPlatformModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CaloriesPlatform")
    View(CaloriesTabOverlayView.self) {
      Prop("dialogMaterial") { (view, enabled: Bool) in view.dialogMaterial = enabled }
      Prop("dialogDark") { (view, dark: Bool) in view.dialogDark = dark }
      Prop("dialogRadius") { (view, radius: Double) in view.dialogRadius = CGFloat(radius) }
      Prop("passthroughContent") { (view, enabled: Bool) in
        view.passthroughContent = enabled
      }
    }
    Constant("isIOSAppOnMac") {
      #if targetEnvironment(macCatalyst)
      return true
      #else
      return ProcessInfo.processInfo.isiOSAppOnMac
      #endif
    }
  }
}
