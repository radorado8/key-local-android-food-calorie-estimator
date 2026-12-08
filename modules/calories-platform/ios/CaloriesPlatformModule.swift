import ExpoModulesCore
import Foundation
import UIKit

// The native tab controller draws above our persistent React panes. Let taps
// outside the bar reach those panes without replacing UIKit's glass material.
final class CaloriesTabOverlayView: ExpoView {
  var passthroughContent = false
  var dialogMaterial = false { didSet { updateDialogMaterial() } }
  var contentMaterial = false { didSet { updateDialogMaterial() } }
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
      if #available(iOS 26.0, *), !contentMaterial {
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

// Use a UIKit accessory for both single-line and multiline React Native inputs.
private final class KeyboardDismissAccessory {
  private var observers: [NSObjectProtocol] = []
  private var label = "Hide keyboard"

  func configure(label: String) {
    self.label = label
    guard observers.isEmpty else { return }
    for name in [UITextField.textDidBeginEditingNotification, UITextView.textDidBeginEditingNotification] {
      observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] notification in
        guard let input = notification.object as? UIView else { return }
        // React Native may finish setting up its default toolbar during focus.
        DispatchQueue.main.async { [weak input] in
          guard let input, input.isFirstResponder else { return }
          self?.attach(to: input)
        }
      })
    }
  }

  private func attach(to input: UIView) {
    let className = NSStringFromClass(type(of: input))
    guard className == "RCTUITextField" || className == "RCTUITextView" else { return }

    let toolbar = UIToolbar()
    let spacer = UIBarButtonItem(barButtonSystemItem: .flexibleSpace, target: nil, action: nil)
    let dismiss = UIBarButtonItem(title: label, image: nil, primaryAction: UIAction { [weak input] _ in
      input?.resignFirstResponder()
    })
    toolbar.items = [spacer, dismiss]
    toolbar.sizeToFit()

    if let field = input as? UITextField {
      field.inputAccessoryView = toolbar
    } else if let textView = input as? UITextView {
      textView.inputAccessoryView = toolbar
    }
    input.reloadInputViews()
  }

  deinit {
    for observer in observers { NotificationCenter.default.removeObserver(observer) }
  }
}

public class CaloriesPlatformModule: Module {
  private let keyboardAccessory = KeyboardDismissAccessory()

  public func definition() -> ModuleDefinition {
    Name("CaloriesPlatform")
    AsyncFunction("configureKeyboardDismiss") { (label: String) in
      self.keyboardAccessory.configure(label: label)
    }.runOnQueue(.main)
    View(CaloriesTabOverlayView.self) {
      Prop("dialogMaterial") { (view, enabled: Bool) in view.dialogMaterial = enabled }
      Prop("contentMaterial") { (view, enabled: Bool) in view.contentMaterial = enabled }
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
