import XCTest
import UIKit

final class NavigationSmokeTests: XCTestCase {
  func testEditorSaveStaysAboveKeyboard() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    let latest = app.buttons.matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "Latest meal", "Posledné jedlo")).firstMatch
    guard latest.waitForExistence(timeout: 10) else { throw XCTSkip("Requires a recorded meal") }
    latest.tap()
    let row = app.buttons.matching(NSPredicate(format: "label IN %@", ["Edit Meal", "Upraviť jedlo"])).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 10))
    row.tap()
    let hide = app.buttons.matching(NSPredicate(format: "label IN %@", ["Hide keyboard", "Skryť klávesnicu"])).firstMatch
    XCTAssertTrue(hide.waitForExistence(timeout: 8))
    let save = app.buttons.matching(NSPredicate(format: "label IN %@", ["Save", "Uložiť"])).firstMatch
    let usable = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == true"), object: save)
    let hitResult = XCTWaiter.wait(for: [usable], timeout: 5)
    let screenshot = XCTAttachment(screenshot: app.screenshot())
    screenshot.name = "meal-editor-keyboard-layout"
    screenshot.lifetime = .keepAlways
    add(screenshot)
    XCTAssertEqual(hitResult, .completed)
    XCTAssertLessThanOrEqual(save.frame.maxY, hide.frame.minY)
    app.buttons.matching(NSPredicate(format: "label IN %@", ["Cancel", "Zrušiť"])).firstMatch.tap()
    XCTAssertTrue(hide.waitForNonExistence(timeout: 5))
  }

  func testHideKeyboardKeepsSearchQuery() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    let search = app.buttons.matching(NSPredicate(format: "label IN %@", ["Search", "Hľadať"])).firstMatch
    XCTAssertTrue(search.waitForExistence(timeout: 20))
    search.tap()
    let input = app.textFields.firstMatch
    XCTAssertTrue(input.waitForExistence(timeout: 10))
    input.tap()
    let hide = app.buttons.matching(NSPredicate(format: "label IN %@", ["Hide keyboard", "Skryť klávesnicu"])).firstMatch
    XCTAssertTrue(hide.waitForExistence(timeout: 5))
    input.typeText("jablko")
    XCTAssertEqual(input.value as? String, "jablko")
    hide.tap()
    XCTAssertTrue(hide.waitForNonExistence(timeout: 5))
    XCTAssertEqual(input.value as? String, "jablko")
  }

  func testHistorySwipeRevealsActionsWithoutDeleting() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    let latest = app.buttons.matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "Latest meal", "Posledné jedlo")).firstMatch
    guard latest.waitForExistence(timeout: 10) else { throw XCTSkip("Requires a recorded meal and the latest-meal preview") }
    latest.tap()
    let row = app.buttons.matching(NSPredicate(format: "label IN %@", ["Edit Meal", "Upraviť jedlo"])).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 10))
    let delete = app.buttons.matching(NSPredicate(format: "label IN %@", ["Delete", "Vymazať"])).firstMatch
    XCTAssertFalse(delete.exists)
    row.swipeLeft()
    XCTAssertTrue(delete.waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label IN %@", ["Favorite Foods", "Obľúbené jedlá"])).firstMatch.exists)
    let screenshot = XCTAttachment(screenshot: app.screenshot())
    screenshot.name = "history-swipe-actions"
    screenshot.lifetime = .keepAlways
    add(screenshot)
    delete.tap()
    let cancel = app.alerts.buttons.matching(NSPredicate(format: "label IN %@", ["Cancel", "Zrušiť"])).firstMatch
    XCTAssertTrue(cancel.waitForExistence(timeout: 5))
    cancel.tap()
    XCTAssertTrue(row.exists)
  }

  // Simulator fixture: one SearchFixture record in each source, with identical IDs.
  func testHomeSearchCombinesHistoryAndFavorites() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    let home = app.buttons.matching(NSPredicate(format: "label IN %@", ["Home", "Domov"])).firstMatch
    XCTAssertTrue(home.waitForExistence(timeout: 30))
    home.tap()
    let search = app.buttons.matching(NSPredicate(format: "label IN %@", ["Search", "Hľadať"])).firstMatch
    XCTAssertTrue(search.waitForExistence(timeout: 10))
    XCTAssertFalse(app.staticTexts["Ťukni: obľúbené"].exists)
    XCTAssertFalse(app.staticTexts["Podrž: história"].exists)
    search.tap()
    let input = app.textFields.firstMatch
    XCTAssertTrue(input.waitForExistence(timeout: 10))
    input.tap()
    sleep(1) // Let the native select-all focus handler settle before synthetic keystrokes.
    input.typeText("fixture")
    XCTAssertEqual(input.value as? String, "fixture")
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label IN %@", ["Denník jedál", "Food Log"])).firstMatch.waitForExistence(timeout: 10))
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label IN %@", ["Obľúbené jedlá", "Favorite Foods"])).firstMatch.waitForExistence(timeout: 10))
    XCTAssertEqual(app.buttons.matching(NSPredicate(format: "label IN %@", ["Upraviť jedlo", "Edit Meal"])).count, 2)
    let image = XCTAttachment(screenshot: app.screenshot())
    image.name = "unified-home-search-both-sources"
    image.lifetime = .keepAlways
    add(image)
    home.tap()
    // Long pressing uses the same search; there is no alternate destination.
    search.press(forDuration: 1.0)
    XCTAssertTrue(input.waitForExistence(timeout: 10))
    input.tap()
    sleep(1) // Let the native select-all focus handler settle before synthetic keystrokes.
    input.typeText("fixture")
    XCTAssertEqual(input.value as? String, "fixture")
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label IN %@", ["Denník jedál", "Food Log"])).firstMatch.waitForExistence(timeout: 10))
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label IN %@", ["Obľúbené jedlá", "Favorite Foods"])).firstMatch.waitForExistence(timeout: 10))
    XCTAssertEqual(app.buttons.matching(NSPredicate(format: "label IN %@", ["Upraviť jedlo", "Edit Meal"])).count, 2)
    home.tap()
    app.buttons.matching(NSPredicate(format: "label IN %@", ["History", "História"])).firstMatch.tap()
    XCTAssertFalse(app.textFields.firstMatch.exists, "Leaving global search must reset the search field")
  }

  func testHomeEnergyVisibility() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    let settings = app.buttons.matching(NSPredicate(format: "label IN %@", ["Settings", "Nastavenia"])).firstMatch
    let home = app.buttons.matching(NSPredicate(format: "label IN %@", ["Home", "Domov"])).firstMatch
    XCTAssertTrue(settings.waitForExistence(timeout: 30))
    let burned = app.switches.matching(NSPredicate(format: "label IN %@", ["Show burned calories", "Zobraziť spálené kalórie"])).firstMatch
    let active = app.switches.matching(NSPredicate(format: "label IN %@", ["Show active calories", "Zobraziť aktívne kalórie"])).firstMatch
    func reveal(_ control: XCUIElement) {
      for _ in 0..<18 { if control.isHittable { return }; app.swipeUp() }
      XCTAssertTrue(control.isHittable)
    }
    settings.tap()
    reveal(burned)
    let originalBurned = burned.value as? String == "1"
    let originalActive = active.value as? String == "1"
    for (burnedOn, activeOn) in [(true, true), (false, true), (true, false), (false, false)] {
      reveal(burned)
      if (burned.value as? String == "1") != burnedOn { burned.tap() }
      reveal(active)
      if (active.value as? String == "1") != activeOn { active.tap() }
      home.tap()
      if !burnedOn { XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "Cel. Spálené", "Burned,")).firstMatch.exists) }
      if !activeOn { XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "Aktívne,", "Active,")).firstMatch.exists) }
      if burnedOn { XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "Cel. Spálené", "Burned,")).firstMatch.waitForExistence(timeout: 5)) }
      if activeOn { XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "Aktívne,", "Active,")).firstMatch.waitForExistence(timeout: 5)) }
      let image = XCTAttachment(screenshot: app.screenshot())
      image.name = "home-burned-\(burnedOn)-active-\(activeOn)"
      image.lifetime = .keepAlways
      add(image)
      settings.tap()
    }
    app.terminate()
    app.launch()
    settings.tap()
    reveal(burned)
    XCTAssertEqual(burned.value as? String, "0")
    XCTAssertEqual(active.value as? String, "0")
    if originalBurned { burned.tap() }
    reveal(active)
    if originalActive { active.tap() }
    home.tap()
  }

  func testMealEditorCameraOnPhone() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    let home = app.buttons.matching(NSPredicate(format: "label IN %@", ["Home", "Domov"])).firstMatch
    XCTAssertTrue(home.waitForExistence(timeout: 30))
    home.tap()
    let latest = app.buttons.matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "Latest meal", "Posledné jedlo")).firstMatch
    if latest.exists { latest.tap() } else {
      app.buttons.matching(NSPredicate(format: "label IN %@", ["History", "História"])).firstMatch.tap()
    }
    let method = app.descendants(matching: .any).matching(NSPredicate(format: "label IN %@", ["Add food using", "Spôsob pridania"])).firstMatch
    XCTAssertTrue(method.waitForExistence(timeout: 10))
    method.tap()
    let manual = app.alerts.buttons.matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "Ručne pridať jedlo", "Add food manually")).firstMatch
    XCTAssertTrue(manual.waitForExistence(timeout: 5))
    manual.tap()
    app.descendants(matching: .any).matching(NSPredicate(format: "label IN %@", ["Add Meal", "Pridať jedlo"])).firstMatch.tap()
    XCTAssertTrue(app.textFields.firstMatch.waitForExistence(timeout: 5))
    app.textFields.firstMatch.typeText("\n")
    sleep(1)
    let camera = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "Fotoaparát", "Camera")).firstMatch
    XCTAssertTrue(camera.waitForExistence(timeout: 5))
    let modal = app.windows.element(boundBy: 1)
    let modalHeight = modal.frame.height
    modal.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 100, dy: (modalHeight - 462) / 2 + 37)).tap()
    let close = app.descendants(matching: .any)["editor-camera-cancel"]
    XCTAssertTrue(close.waitForExistence(timeout: 12))
    XCTAssertTrue(app.descendants(matching: .any)["editor-camera-shutter"].exists)
    let image = XCTAttachment(screenshot: app.screenshot())
    image.name = "iphone-editor-camera"
    image.lifetime = .keepAlways
    add(image)
    XCTAssertGreaterThanOrEqual(close.frame.minY, 44, "Camera close button must be below the status bar")
    XCTAssertTrue(close.isHittable)
    close.tap()
    XCTAssertTrue(close.waitForNonExistence(timeout: 5), "Tapping the cross must actually dismiss the camera")
    XCTAssertTrue(app.textFields.firstMatch.waitForExistence(timeout: 5))
    let gallery = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "Galéria", "Gallery")).firstMatch
    XCTAssertTrue(gallery.waitForExistence(timeout: 5))
    gallery.tap()
    let cancelGallery = app.buttons.matching(NSPredicate(format: "label IN %@", ["Cancel", "Zrušiť"])).firstMatch
    XCTAssertTrue(cancelGallery.waitForExistence(timeout: 10))
    let galleryImage = XCTAttachment(screenshot: app.screenshot())
    galleryImage.name = "iphone-editor-gallery"
    galleryImage.lifetime = .keepAlways
    add(galleryImage)
    cancelGallery.tap()
    XCTAssertTrue(app.textFields.firstMatch.waitForExistence(timeout: 5))
    app.descendants(matching: .any).matching(NSPredicate(format: "label IN %@", ["Cancel", "Zrušiť"])).firstMatch.tap()
  }

  func testHomeCameraOpensAndCloses() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    let home = app.buttons.matching(NSPredicate(format: "label IN %@", ["Home", "Domov"])).firstMatch
    XCTAssertTrue(home.waitForExistence(timeout: 30))
    home.tap()
    let camera = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "Fotoaparát", "Camera")).firstMatch
    XCTAssertTrue(camera.waitForExistence(timeout: 10))
    camera.tap()
    let closeCamera = app.descendants(matching: .any)["camera-cancel"]
    XCTAssertTrue(closeCamera.waitForExistence(timeout: 10))
    XCTAssertTrue(app.descendants(matching: .any)["camera-shutter"].exists)
    let image = XCTAttachment(screenshot: app.screenshot())
    image.name = "home-camera-controls"
    image.lifetime = .keepAlways
    add(image)
    closeCamera.tap()
    sleep(2)
    XCTAssertTrue(camera.waitForExistence(timeout: 10))
  }

  func testAppleHealthCanBeEnabled() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    let settings = app.buttons.matching(NSPredicate(format: "label IN %@", ["Settings", "Nastavenia"])).firstMatch
    XCTAssertTrue(settings.waitForExistence(timeout: 30))
    settings.tap()
    let health = app.switches["Apple Health"]
    XCTAssertTrue(health.waitForExistence(timeout: 10))
    for _ in 0..<4 { if health.isHittable { break }; app.swipeUp() }
    if health.value as? String != "1" { health.tap() }
    let enabled = NSPredicate(format: "value == '1'")
    let expectation = XCTNSPredicateExpectation(predicate: enabled, object: health)
    XCTAssertEqual(XCTWaiter.wait(for: [expectation], timeout: 15), .completed, "Apple Health should enable without missing-entitlement errors")
    let image = XCTAttachment(screenshot: app.screenshot())
    image.name = "apple-health-enabled"
    image.lifetime = .keepAlways
    add(image)
  }

  func testCalorieDeficitCalculator() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    let settings = app.buttons.matching(NSPredicate(format: "label IN %@", ["Settings", "Nastavenia"])).firstMatch
    XCTAssertTrue(settings.waitForExistence(timeout: 30))
    settings.tap()
    let calculator = app.buttons.matching(NSPredicate(format: "label IN %@", ["Calorie deficit", "Kalorický deficit"])).firstMatch
    XCTAssertTrue(calculator.waitForExistence(timeout: 10))
    calculator.tap()
    let field = app.textFields.matching(NSPredicate(format: "label IN %@", ["Daily deficit (kcal)", "Denný deficit (kcal)"])).firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    field.tap()
    field.typeText("500")
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label IN %@", ["55.6 g", "55,6 g"])).firstMatch.exists)
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label IN %@", ["388.9 g", "388,9 g"])).firstMatch.exists)
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "666.7", "666,7")).firstMatch.exists)
    let image = XCTAttachment(screenshot: app.screenshot())
    image.name = "calorie-deficit-calculator"
    image.lifetime = .keepAlways
    add(image)
    app.buttons.matching(NSPredicate(format: "label IN %@", ["Cancel", "Zrušiť"])).firstMatch.tap()
  }

  func testGoalFollowsExpenditure() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    let settings = app.buttons.matching(NSPredicate(format: "label IN %@", ["Settings", "Nastavenia"])).firstMatch
    let home = app.buttons.matching(NSPredicate(format: "label IN %@", ["Home", "Domov"])).firstMatch
    XCTAssertTrue(settings.waitForExistence(timeout: 30))
    settings.tap()
    let linked = app.switches.matching(NSPredicate(format: "label IN %@", ["Cieľ podľa odhadu celodenného výdaja", "Use estimated full-day expenditure as goal"])).firstMatch
    func scrollTo(_ element: XCUIElement, up: Bool) {
      for _ in 0..<14 {
        if element.isHittable { return }
        if up { app.swipeUp() } else { app.swipeDown() }
      }
    }
    let enable = app.buttons.matching(NSPredicate(format: "label IN %@", ["Zapnúť odhad celodenného výdaja", "Enable full-day expenditure estimate"])).firstMatch
    let disable = app.buttons.matching(NSPredicate(format: "label IN %@", ["Vypnúť odhad celodenného výdaja", "Disable full-day expenditure estimate"])).firstMatch
    if disable.exists { scrollTo(disable, up: true); disable.tap() }
    scrollTo(linked, up: false)
    XCTAssertFalse(linked.isEnabled)
    scrollTo(enable, up: true)
    XCTAssertTrue(enable.isHittable)
    enable.tap()
    scrollTo(linked, up: false)
    XCTAssertTrue(linked.isEnabled)
    XCTAssertEqual(linked.value as? String, "0")
    linked.tap()
    XCTAssertEqual(linked.value as? String, "1")
    home.tap()
    // The tappable calorie table is exposed as one combined accessibility label.
    let table = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@ OR label BEGINSWITH %@", "Prijaté,", "Intake,")).firstMatch
    XCTAssertTrue(table.waitForExistence(timeout: 5))
    let label = table.label
    let goal = try XCTUnwrap(label.range(of: "Cieľ,") ?? label.range(of: "Goal,"))
    let remaining = try XCTUnwrap(label.range(of: "Zostáva,") ?? label.range(of: "Left,"))
    let burned = try XCTUnwrap(label.range(of: "Cel. Spálené,") ?? label.range(of: "Burned,"))
    XCTAssertLessThan(goal.lowerBound, remaining.lowerBound)
    XCTAssertLessThan(remaining.lowerBound, burned.lowerBound)
    XCTAssertFalse(label.contains("Den. výdaj"))
    let image = XCTAttachment(screenshot: app.screenshot())
    image.name = "goal-follows-expenditure-home"
    image.lifetime = .keepAlways
    add(image)
    app.terminate()
    app.launch()
    settings.tap()
    XCTAssertTrue(linked.waitForExistence(timeout: 10))
    XCTAssertEqual(linked.value as? String, "1", "Preference must survive restart")
    scrollTo(disable, up: true)
    disable.tap()
    scrollTo(linked, up: false)
    XCTAssertEqual(linked.value as? String, "0")
    XCTAssertFalse(linked.isEnabled)
    scrollTo(enable, up: true)
    enable.tap()
    scrollTo(linked, up: false)
    XCTAssertEqual(linked.value as? String, "0", "Re-enabling the estimate must preserve the manual goal mode")
    linked.tap()
    home.tap()
  }

  func testSystemDialogForms() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    func button(_ labels: [String]) -> XCUIElement {
      app.descendants(matching: .any).matching(NSPredicate(format: "label IN %@", labels)).firstMatch
    }
    func capture(_ name: String) {
      let image = XCTAttachment(screenshot: app.screenshot())
      image.name = name
      image.lifetime = .keepAlways
      add(image)
    }
    let home = app.buttons.matching(NSPredicate(format: "label IN %@", ["Home", "Domov"])).firstMatch
    XCTAssertTrue(home.waitForExistence(timeout: 30))
    home.tap()
    app.buttons.matching(NSPredicate(format: "label ENDSWITH %@", "Text")).firstMatch.tap()
    XCTAssertTrue(app.textViews.firstMatch.waitForExistence(timeout: 5))
    capture("system-dialog-text-keyboard")
    button(["Cancel", "Zrušiť"]).tap()

    app.buttons.matching(NSPredicate(format: "label IN %@", ["History", "História"])).firstMatch.tap()
    button(["Add food using", "Spôsob pridania"]).tap()
    XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 5))
    capture("system-dialog-add-method")
    app.alerts.buttons.matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "Ručne pridať jedlo", "Add food manually")).firstMatch.tap()
    button(["Add Meal", "Pridať jedlo"]).tap()
    XCTAssertTrue(app.textFields.firstMatch.waitForExistence(timeout: 5))
    app.textFields.firstMatch.tap()
    capture("system-dialog-add-meal-keyboard")
    button(["Cancel", "Zrušiť"]).tap()

    home.tap()
    let latest = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@ OR label BEGINSWITH %@", "Posledné jedlo", "Latest meal")).firstMatch
    if latest.exists {
      latest.tap()
      let edit = app.buttons.matching(NSPredicate(format: "label IN %@", ["Edit Meal", "Upraviť jedlo"])).firstMatch
      XCTAssertTrue(edit.waitForExistence(timeout: 5))
      edit.tap()
      XCTAssertTrue(app.textFields.firstMatch.waitForExistence(timeout: 5))
      app.textFields.firstMatch.tap()
      capture("system-dialog-edit-meal-keyboard")
      button(["Cancel", "Zrušiť"]).tap()
    }
    home.tap()
  }

  func testGlassBarAllowsContentInteraction() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    let home = app.buttons.matching(NSPredicate(format: "label IN %@", ["Home", "Domov"])).firstMatch
    guard home.waitForExistence(timeout: 30) else { return XCTFail("Home tab missing") }
    home.tap()
    let textButton = app.buttons.matching(NSPredicate(format: "label ENDSWITH %@", "Text")).firstMatch
    XCTAssertTrue(textButton.waitForExistence(timeout: 5))
    textButton.tap()
    XCTAssertTrue(app.textViews.firstMatch.waitForExistence(timeout: 5), "The native overlay must let taps reach the text dialog")
    let cancel = app.descendants(matching: .any).matching(NSPredicate(format: "label IN %@", ["Cancel", "Zrušiť"])).firstMatch
    XCTAssertTrue(cancel.waitForExistence(timeout: 5))
    cancel.tap()
    let history = app.buttons.matching(NSPredicate(format: "label IN %@", ["History", "História"])).firstMatch
    history.tap()
    app.swipeUp()
    app.swipeUp()
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = "glass-history-scrolled"
    attachment.lifetime = .keepAlways
    add(attachment)
    XCTAssertTrue(history.isHittable)
    home.tap()
    XCTAssertTrue(textButton.isHittable)
  }

  func testNativeTabsAndRotation() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    let labels = [
      ["Home", "Domov", "Inicio", "Accueil", "Strona główna"],
      ["History", "História", "Historie", "Verlauf", "Historial", "Historique", "Cronologia", "Historia"],
      ["Favorites", "Obľúbené", "Oblíbené", "Favoriten", "Favoritos", "Favoris", "Preferiti", "Ulubione"],
      ["Analytics", "Analýza", "Analyse", "Análisis", "Analisi", "Analiza"],
      ["Settings", "Nastavenia", "Nastavení", "Einstellungen", "Ajustes", "Réglages", "Paramètres", "Impostazioni", "Ustawienia"]
    ]
    func tab(_ index: Int) -> XCUIElement {
      app.buttons.matching(NSPredicate(format: "label IN %@", labels[index])).firstMatch
    }
    // iOS 27 exposes the vertical rail as toolbar buttons, not an AXTabBar.
    let home = tab(0)
    let history = tab(1)
    XCTAssertTrue(history.waitForExistence(timeout: 30), "System navigation must be visible")
    let bounds = app.windows.firstMatch.frame
    if bounds.width >= 840 && bounds.height >= 520 && bounds.width > bounds.height {
      XCTAssertFalse(home.exists, "Home is already pinned in the left pane")
    }
    func capture(_ name: String) {
      let attachment = XCTAttachment(screenshot: app.screenshot())
      attachment.name = name
      attachment.lifetime = .keepAlways
      add(attachment)
    }
    capture("01-home")
    for index in [1, 2, 3, 4] {
      let button = tab(index)
      XCTAssertTrue(button.isHittable)
      button.tap()
      // iPad's floating tab buttons do not expose the selected AX trait.
      // Preserve screenshots of each screen for visual verification there.
      if UIDevice.current.userInterfaceIdiom != .pad {
        let selected = NSPredicate(format: "selected == true")
        expectation(for: selected, evaluatedWith: button)
        waitForExpectations(timeout: 10)
      }
      XCTAssertEqual(app.state, .runningForeground)
      capture("02-tab-\(index)")
    }
    if home.exists { home.tap() } else { history.tap() }
    XCUIDevice.shared.orientation = .landscapeLeft
    XCTAssertTrue(history.waitForExistence(timeout: 10))
    capture("03-landscape")
    XCUIDevice.shared.orientation = .portrait
    capture("04-portrait")
    XCTAssertEqual(app.state, .runningForeground)
  }
}
