# CaloriesPlatform

Small local Expo module exposing `ProcessInfo.isiOSAppOnMac` (and Mac Catalyst) as the `isIOSAppOnMac` constant. A window's size or the iPad interface idiom cannot distinguish a physical iPad from an iPad app running on an Apple Silicon Mac.

`AdaptiveTabNavigator` uses this flag to render its bottom navigation on Mac while keeping system-native tabs on iPhone, iPad and Duo. Android/web do not import this native module. Rebuild the iOS app after changing the module; a JavaScript refresh alone cannot add native modules. The JavaScript import is optional so older binaries remain usable.

The module also provides a tab overlay view for compact iPhone windows on iOS 26 and newer. It leaves UIKit's bar material untouched and passes touches outside `UITabBar` to the persistent React panes below. The native host and measuring screens use transparent backgrounds in this mode, so scrolling content can be sampled by the system glass. Home still reserves the measured bar inset; Settings adds enough bottom scroll padding to reveal its last control. iPad, expanded Duo, Mac and Android retain their previous layout. The overlay requires a rebuilt native binary.

Apple API: https://developer.apple.com/documentation/foundation/processinfo/isiosapponmac

`DialogSurface.ios.js` also uses this view with `dialogMaterial` enabled as a noninteractive background behind custom form controls. It renders UIKit's regular glass on iOS 26+, system material blur on older iOS, and an opaque system background when Reduce Transparency is enabled. The same surface and dimming layer are shared by meal add/edit, weight, choice, list, API key, model, category, goal, meal time and terms dialogs. Native alerts remain UIKit alerts. Android uses the original opaque surfaces. Camera and photo preview screens remain full-screen content.
