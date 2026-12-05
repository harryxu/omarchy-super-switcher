import QtQuick
import QtCore
import Quickshell
import Quickshell.Hyprland
import Quickshell.Io
import "SwitcherModel.js" as SwitcherModel
import "SwitcherKeys.js" as SwitcherKeys
import "WorkspaceModel.js" as WorkspaceModel

// For local development, symlink this checkout at ~/.config/omarchy/plugins/harryxu.super-switcher.
// Run `omarchy-shell shell rescanPlugins`, then `omarchy plugin enable harryxu.super-switcher`.
// After editing QML, run `omarchy restart shell` to clear the component cache.
Item {
  id: root

  property var recentWindows: []
  property bool observedActiveWindow: false
  property string pendingFocusTarget: ""
  property bool pendingWorkspaceFocus: false
  property var pendingAppWorkspaceId: null
  property bool pendingSwitchFocus: false
  property var sentSwitchFocusTargets: []
  property string pendingCursorPosition: ""
  property bool currentWorkspaceAppsOnly: false
  property int appSessionWorkspaceId: 0
  property var windowSessionApp: null
  property var quitRequests: []
  property var pendingCycles: []
  property string workspacePreviewMode: "static"
  property string backgroundMode: "system"
  property int borderWidth: -1
  property string appModifier: "alt"
  property string workspaceModifier: "alt"
  readonly property string bindingOwner: Date.now().toString(16) + Math.random().toString(16).slice(2)
  property string verifiedBindingScan: ""
  property var verifiedBindingSnapshot: null

  FileView {
    id: previewModeFile
    path: StandardPaths.writableLocation(StandardPaths.ConfigLocation) + "/omarchy/super-switcher-preview-mode"
    watchChanges: true
    printErrors: false
    blockWrites: true
    onFileChanged: reload()
    onLoaded: root.workspacePreviewMode = text().trim() === "live" ? "live" : "static"
    onLoadFailed: root.workspacePreviewMode = "static"
  }

  FileView {
    id: shortcutModifiersFile
    path: StandardPaths.writableLocation(StandardPaths.ConfigLocation) + "/omarchy/super-switcher-modifiers"
    watchChanges: true
    printErrors: false
    blockWrites: true
    onFileChanged: reload()
    onLoaded: {
      var parsed = SwitcherKeys.parseModifierConfig(text())
      root.applyShortcutModifiers(parsed.apps, parsed.workspaces)
    }
    onLoadFailed: root.applyShortcutModifiers("alt", "alt")
  }

  FileView {
    id: backgroundModeFile
    path: StandardPaths.writableLocation(StandardPaths.ConfigLocation) + "/omarchy/super-switcher-background-mode"
    watchChanges: true
    printErrors: false
    blockWrites: true
    onFileChanged: reload()
    onLoaded: {
      var mode = text().trim()
      root.applyBackgroundMode(mode === "blur" || mode === "translucent" ? mode : "system")
    }
    onLoadFailed: root.applyBackgroundMode("system")
  }

  FileView {
    id: borderWidthFile
    path: StandardPaths.writableLocation(StandardPaths.ConfigLocation) + "/omarchy/super-switcher-border-width"
    watchChanges: true
    printErrors: false
    blockWrites: true
    onFileChanged: reload()
    onLoaded: root.borderWidth = root.parseBorderWidth(text())
    onLoadFailed: root.borderWidth = -1
  }

  function parseBorderWidth(value: string): int {
    var width = value.trim()
    return /^[0-6]$/.test(width) ? Number(width) : -1
  }

  function applyBackgroundMode(mode) {
    if (root.backgroundMode === mode) return
    if (panel.active) panel.cancel()
    root.backgroundMode = mode
  }

  function applyShortcutModifiers(apps, workspaces) {
    if (root.appModifier === apps && root.workspaceModifier === workspaces) return
    root.appModifier = apps
    root.workspaceModifier = workspaces
    if (panel.active) panel.cancel()
    root.syncSubmap()
    root.restoreRuntimeConfig()
  }

  function syncSubmap() {
    // Serialize enter/leave commands. A rapid close/reopen must not let an
    // older leave command reset the new session's input mode.
    if (!panel.showRequested) panel.inputReady = false
    if (submapControl.running) return
    submapControl.entering = panel.showRequested
    submapControl.generation = panel.releaseGeneration
    var command = SwitcherKeys.submapCommand(panel.showRequested)
    // Read the current options as part of entering the submap, including changes made since a reload.
    submapControl.readingBlur = panel.showRequested && root.backgroundMode !== "translucent"
    submapControl.command = submapControl.readingBlur
      ? ["hyprctl", "repl", command + " " + SwitcherKeys.blurStateCommand(root.backgroundMode === "system")]
      : ["hyprctl", "eval", command]
    submapControl.running = true
  }

  function appEntries() {
    return DesktopEntries.applications.values || []
  }

  function runningApps(workspaceId) {
    return SwitcherModel.buildApps(Hyprland.toplevels.values || [], root.appEntries(), root.recentWindows, workspaceId)
  }

  function sessionApps() {
    return root.runningApps(root.currentWorkspaceAppsOnly ? root.appSessionWorkspaceId : null)
  }

  function refreshApps() {
    if (!panel.active || !panel.appMode) return
    var selected = panel.apps[panel.selectedIndex]
    var apps = root.sessionApps()
    if (!apps.length) { panel.cancel(); return }
    var selectedIndex = SwitcherModel.selectionIndex(apps, selected ? selected.id : "", panel.selectedIndex)
    panel.apps = apps
    panel.selectedIndex = selectedIndex
  }

  function setAppScope(currentWorkspaceOnly) {
    if (!panel.active || !panel.appMode || root.currentWorkspaceAppsOnly === currentWorkspaceOnly) return
    if (currentWorkspaceOnly)
      root.appSessionWorkspaceId = Hyprland.focusedWorkspace ? Hyprland.focusedWorkspace.id : 0
    root.currentWorkspaceAppsOnly = currentWorkspaceOnly
    root.refreshApps()
  }

  function rememberFocus(window) {
    if (window && window.address)
      root.recentWindows = SwitcherModel.touchWindow(root.recentWindows, window.address)
  }

  function windowFocusTarget(address) {
    var hex = String(address || "").replace(/^0x/i, "")
    return /^[0-9a-f]+$/i.test(hex) ? "address:0x" + hex.toLowerCase() : ""
  }

  function windowForFocusTarget(target) {
    var windows = Hyprland.toplevels.values || []
    for (var i = 0; i < windows.length; i++) {
      var window = windows[i]
      if (window && root.windowFocusTarget(window.address) === target
          && SwitcherModel.isSwitchableWindow(window)) return window
    }
    return null
  }

  function currentSwitchWindow(workspaceId) {
    var targets = root.sentSwitchFocusTargets
    var target = root.pendingSwitchFocus ? root.pendingFocusTarget : targets[targets.length - 1]
    var window = target ? root.windowForFocusTarget(target) : null
    if (window && (workspaceId === null || SwitcherModel.windowInWorkspace(window, workspaceId)))
      return window
    var active = Hyprland.activeToplevel
    if (active || root.observedActiveWindow) return active
    // The initial clients snapshot can arrive before the first focus event.
    return (Hyprland.toplevels.values || []).find(function(candidate) {
      return SwitcherModel.isSwitchableWindow(candidate) && (candidate.lastIpcObject || {}).focusHistoryID === 0
        && (workspaceId === null || SwitcherModel.windowInWorkspace(candidate, workspaceId))
    }) || null
  }

  function clearSwitchFocus() {
    if (root.pendingSwitchFocus) root.pendingFocusTarget = ""
    root.pendingSwitchFocus = false
    root.sentSwitchFocusTargets = []
    focusExpiry.stop()
  }

  function expireSwitchFocus() {
    root.sentSwitchFocusTargets = []
    if (!root.pendingSwitchFocus) root.rememberFocus(Hyprland.activeToplevel)
  }

  function observeFocus() {
    var window = Hyprland.activeToplevel
    var target = root.windowFocusTarget(window ? window.address : "")
    if (!target) return
    root.observedActiveWindow = true
    var targets = root.sentSwitchFocusTargets
    var index = targets.indexOf(target)
    if (index >= 0) {
      targets.splice(0, index + 1)
      if (!targets.length) focusExpiry.stop()
      // An earlier switch can report focus after the next tap has committed.
      if (root.pendingSwitchFocus || targets.length) return
    } else {
      root.clearSwitchFocus()
    }
    root.rememberFocus(window)
  }

  function restoreRuntimeConfig() {
    // Theme changes reload Hyprland without recreating this plugin. The
    // compositor discards runtime bindings and layer rules during that reload.
    root.verifiedBindingScan = ""
    checkShortcut.pending = []
    registerBindings.request()
    bindRetry.attempts = 0
    bindRetry.restart()
  }

  function focusedScreen() {
    var monitor = Hyprland.focusedMonitor
    var screens = Quickshell.screens
    for (var i = 0; i < screens.length; i++) {
      if (monitor && screens[i].name === monitor.name) return screens[i]
    }
    return screens.length ? screens[0] : null
  }

  function cycle(step, heldKeys, currentWorkspaceOnly) {
    if (panel.active && panel.appMode) {
      root.setAppScope(!!currentWorkspaceOnly)
      if (!panel.active) return
      if (step > 0) panel.next(); else panel.prev()
      return
    }
    root.currentWorkspaceAppsOnly = !!currentWorkspaceOnly
    root.appSessionWorkspaceId = Hyprland.focusedWorkspace ? Hyprland.focusedWorkspace.id : 0
    var window = root.currentSwitchWindow(root.currentWorkspaceAppsOnly ? root.appSessionWorkspaceId : null)
    root.rememberFocus(window)
    var apps = root.sessionApps()
    if (!apps.length) { panel.cancel(); return }
    var current = SwitcherModel.appForWindow(window, root.appEntries())
    panel.open(apps, SwitcherModel.initialIndex(apps, current ? current.id : "", step), heldKeys, "apps")
  }

  function cycleWindows(step, heldKeys) {
    if (panel.active && panel.windowMode) {
      if (step > 0) panel.next(); else panel.prev()
      return
    }
    var current = Hyprland.activeToplevel
    var entries = root.appEntries()
    var app = SwitcherModel.appForWindow(current, entries)
    var windows = SwitcherModel.buildWindows(Hyprland.toplevels.values || [], entries, app ? app.id : "")
    if (windows.length < 2) { panel.cancel(); return }
    // A pending switch in this app can be newer than the reported focus.
    var requested = root.currentSwitchWindow(null)
    if (windows.some(function(entry) { return entry.window === requested })) current = requested
    root.windowSessionApp = app
    panel.open(windows, SwitcherModel.initialIndex(windows, current.address, step), heldKeys, "windows")
  }

  function refreshWindows() {
    if (!panel.active || !panel.windowMode) return
    var windows = SwitcherModel.buildWindows(Hyprland.toplevels.values || [], root.appEntries(), root.windowSessionApp.id)
    if (windows.length < 2) { panel.cancel(); return }
    if (windows.length === panel.apps.length && windows.every(function(entry, index) {
      return entry.window === panel.apps[index].window
    })) return
    var selected = panel.apps[panel.selectedIndex]
    var index = SwitcherModel.selectionIndex(windows, selected ? selected.id : "", panel.selectedIndex)
    panel.apps = windows
    panel.selectedIndex = index
  }

  function workspaceEntries() {
    return WorkspaceModel.buildWorkspaces(Hyprland.workspaces.values || [])
  }

  function cycleWorkspaces(step, heldKeys) {
    if (panel.active && panel.workspaceMode) {
      if (step > 0) panel.next(); else panel.prev()
      return
    }
    Hyprland.refreshMonitors()
    Hyprland.refreshWorkspaces()
    Hyprland.refreshToplevels()
    var workspaces = root.workspaceEntries()
    if (!workspaces.length) return
    var current = Hyprland.focusedWorkspace
    // Keep the preview mode fixed while the switcher is open.
    panel.workspaceLivePreview = root.workspacePreviewMode === "live"
    panel.open(workspaces, SwitcherModel.initialIndex(workspaces, current ? String(current.id) : "", step), heldKeys, "workspaces")
  }

  function updateWorkspaces() {
    if (!panel.active || !panel.workspaceMode) return
    var selected = panel.apps[panel.selectedIndex]
    var workspaces = root.workspaceEntries()
    if (!workspaces.length) { panel.cancel(); return }
    var index = Math.min(panel.selectedIndex, workspaces.length - 1)
    for (var i = 0; i < workspaces.length; i++) {
      if (selected && workspaces[i].id === selected.id) { index = i; break }
    }
    panel.apps = workspaces
    panel.selectedIndex = Math.max(0, index)
  }

  function activateWorkspace(id) {
    // A workspace may disappear during selection; never recreate a stale one.
    var workspaces = root.workspaceEntries()
    for (var i = 0; i < workspaces.length; i++) {
      if (workspaces[i].id !== id) continue
      root.clearSwitchFocus()
      root.pendingFocusTarget = id
      root.pendingWorkspaceFocus = true
      restoreCursorWarps.stop()
      if (!cursorCapture.running) cursorCapture.running = true
      return
    }
  }

  IconResolver { id: iconResolver }

  function iconSource(app) {
    var name = SwitcherModel.iconName(app)
    if (name === "application-x-executable") return Qt.resolvedUrl("assets/default-app.svg")
    if (name.indexOf("/") === 0) return "file://" + name
    if (/^(file|image):/.test(name)) return name
    return Quickshell.iconPath(name, true) || iconResolver.iconSource(name) || Qt.resolvedUrl("assets/default-app.svg")
  }

  function activateApp(id) {
    // Resolve against live windows: a program may close while the HUD is open.
    var apps = root.sessionApps()
    for (var i = 0; i < apps.length; i++) {
      if (apps[i].id !== id) continue
      root.activateWindow(apps[i].addresses[0], root.currentWorkspaceAppsOnly ? root.appSessionWorkspaceId : null, true)
      return
    }
  }

  function activateWindow(rawAddress, workspaceId, fromSwitcher) {
    var target = root.windowFocusTarget(rawAddress)
    if (!target) return
    if (!fromSwitcher) root.clearSwitchFocus()
    root.pendingFocusTarget = target
    root.pendingWorkspaceFocus = false
    root.pendingAppWorkspaceId = workspaceId
    root.pendingSwitchFocus = !!fromSwitcher
    root.recentWindows = SwitcherModel.touchWindow(root.recentWindows, rawAddress)
    restoreCursorWarps.stop()
    if (!cursorCapture.running) cursorCapture.running = true
  }

  function showQuitDialog(window) {
    root.quitRequests = []
    panel.cancel()
    root.activateWindow(window.address, null)
  }

  function quitApp(id) {
    var selected = panel.apps[panel.selectedIndex]
    if (!selected || selected.id !== id || !selected.quitId) return
    var windows = Hyprland.toplevels.values || []
    var entries = root.appEntries()
    var anchor = windows.find(function(window) { return window && window.address === selected.addresses[0] })
    var quitId = selected.quitId
    if (SwitcherModel.quitAppId(anchor, entries) !== quitId) { root.refreshApps(); return }
    // Q uses the selected window's identity even when A limits the displayed list.
    var plan = SwitcherModel.quitPlan(windows, entries, quitId)
    if (plan.dialog) { root.showQuitDialog(plan.dialog); return }
    if (!plan.windows.length) { root.refreshApps(); return }
    for (var i = 0; i < root.quitRequests.length; i++) {
      if (root.quitRequests[i].id === quitId) return
    }
    root.quitRequests = root.quitRequests.concat([{
      id: quitId, expires: Date.now() + 5000,
      addresses: plan.windows.map(function(window) { return window.address })
    }])
    for (var j = 0; j < plan.windows.length; j++) {
      var window = plan.windows[j]
      if (window.wayland) window.wayland.close()
      else {
        var address = String(window.address).replace(/^0x/i, "")
        if (/^[0-9a-f]+$/i.test(address))
          Hyprland.dispatch("hl.dsp.window.close({ window = \"address:0x" + address + "\" })")
      }
    }
  }

  function checkQuitRequests() {
    var pending = []
    var windows = Hyprland.toplevels.values || []
    var entries = root.appEntries()
    for (var i = 0; i < root.quitRequests.length; i++) {
      var request = root.quitRequests[i]
      if (request.expires <= Date.now()) continue
      var plan = SwitcherModel.quitPlan(windows, entries, request.id, request.addresses)
      if (plan.dialog) { root.showQuitDialog(plan.dialog); return }
      if (plan.windows.length) pending.push(request)
    }
    root.quitRequests = pending
  }

  function requestCycle(step, mode) {
    // Preserve order for ordinary IPC bursts without keeping an unbounded backlog.
    if (root.pendingCycles.length >= 8) return
    root.pendingCycles.push(SwitcherKeys.cycleCommand(step, mode))
    if (!cycleRequest.running) root.runNextCycleRequest()
  }

  function runNextCycleRequest() {
    if (!root.pendingCycles.length) return
    cycleRequest.command = ["hyprctl", "eval", root.pendingCycles.shift()]
    cycleRequest.running = true
  }

  HyprlandProcess {
    id: cycleRequest
    onExited: function(exitCode, exitStatus) {
      if (exitCode !== 0 || exitStatus !== 0) root.pendingCycles = []
      else root.runNextCycleRequest()
    }
  }

  SwitcherIpcHandler {
    id: switcherIpc
    target: "harryxu.super-switcher"
    function shortcutPressed(step: int, keycodes: string, mode: string, press: int): void {
      var heldKeys = SwitcherKeys.parseHeldKeys(keycodes)
      if (heldKeys === null) return
      if (mode === "localApps") {
        root.cycle(step, heldKeys, true)
        mode = "apps"
      } else if (mode === "apps") root.cycle(step, heldKeys, false)
      else if (mode === "windows") root.cycleWindows(step, heldKeys)
      else if (mode === "workspaces") root.cycleWorkspaces(step, heldKeys)
      else return
      if (panel.active && panel.mode === mode) panel.repeatShortcut(step, press)
    }
    function altTabNext(): void { root.requestCycle(1, "apps") }
    function altTabPrev(): void { root.requestCycle(-1, "apps") }
    function cycleHeld(step: int, keycodes: string): void {
      var heldKeys = SwitcherKeys.parseHeldKeys(keycodes)
      if (heldKeys !== null) root.cycle(step, heldKeys, false)
    }
    function localCycleHeld(step: int, keycodes: string): void {
      var heldKeys = SwitcherKeys.parseHeldKeys(keycodes)
      if (heldKeys !== null) root.cycle(step, heldKeys, true)
    }
    function windowCycleHeld(step: int, keycodes: string): void {
      var heldKeys = SwitcherKeys.parseHeldKeys(keycodes)
      if (heldKeys !== null) root.cycleWindows(step, heldKeys)
    }
    function workspaceNext(): void { root.requestCycle(1, "workspaces") }
    function workspacePrev(): void { root.requestCycle(-1, "workspaces") }
    function workspaceCycleHeld(step: int, keycodes: string): void {
      var heldKeys = SwitcherKeys.parseHeldKeys(keycodes)
      if (heldKeys !== null) root.cycleWorkspaces(step, heldKeys)
    }
    function workspacePreviewMode(): string { return root.workspacePreviewMode }
    function setWorkspacePreviewMode(mode: string): string {
      if (mode !== "static" && mode !== "live") return "Expected static or live."
      previewModeFile.setText(mode + "\n")
      // Read back the saved value before reporting success to the caller.
      previewModeFile.reload()
      previewModeFile.waitForJob()
      return previewModeFile.loaded && previewModeFile.text().trim() === mode
        ? mode : "Could not save workspace preview mode."
    }
    function backgroundMode(): string { return root.backgroundMode }
    function setBackgroundMode(mode: string): string {
      if (mode !== "system" && mode !== "blur" && mode !== "translucent")
        return "Expected system, blur, or translucent."
      backgroundModeFile.setText(mode + "\n")
      backgroundModeFile.reload()
      backgroundModeFile.waitForJob()
      if (!backgroundModeFile.loaded || backgroundModeFile.text().trim() !== mode)
        return "Could not save background mode."
      root.applyBackgroundMode(mode)
      return mode
    }
    function borderWidth(): string { return root.borderWidth < 0 ? "default" : String(root.borderWidth) }
    function setBorderWidth(width: string): string {
      var parsed = root.parseBorderWidth(width)
      if (parsed < 0) return "Expected an integer from 0 to 6."
      var value = String(parsed)
      borderWidthFile.setText(value + "\n")
      borderWidthFile.reload()
      borderWidthFile.waitForJob()
      if (!borderWidthFile.loaded || borderWidthFile.text().trim() !== value)
        return "Could not save border width."
      root.borderWidth = parsed
      return value
    }
    function shortcutModifiers(): string { return root.appModifier + " ctrl+" + root.workspaceModifier }
    function setShortcutModifiers(apps: string, workspaces: string): string {
      var nextApps = SwitcherKeys.normalizeModifier(apps, "")
      var nextWorkspaces = SwitcherKeys.normalizeWorkspaceModifier(workspaces)
      if (!nextApps || !nextWorkspaces)
        return "Expected alt or super for each mode. Workspace shortcuts also use Ctrl."
      var value = nextApps + " " + nextWorkspaces
      shortcutModifiersFile.setText(value + "\n")
      shortcutModifiersFile.reload()
      shortcutModifiersFile.waitForJob()
      if (!shortcutModifiersFile.loaded || shortcutModifiersFile.text().trim() !== value)
        return "Could not save shortcut modifiers."
      root.applyShortcutModifiers(nextApps, nextWorkspaces)
      return shortcutModifiers()
    }
    function macosShortcutConfig(): string {
      return SwitcherKeys.macosShortcutConfig()
    }
    // All switchers share this IPC command, including during the hold delay.
    function altTabCancel(): void { panel.cancel() }
  }

  Connections {
    target: Hyprland
    function onActiveToplevelChanged() { root.observeFocus() }
    function onFocusedWorkspaceChanged() {
      if (panel.active && panel.appMode && root.currentWorkspaceAppsOnly
          && (!Hyprland.focusedWorkspace || Hyprland.focusedWorkspace.id !== root.appSessionWorkspaceId))
        panel.cancel()
    }
    function onRawEvent(event) {
      if (!event) return
      if (String(event.name) === "custom") {
        // Physical shortcuts and hold decisions arrive in compositor order over socket2.
        var data = String(event.data)
        var check = /^harryxu\.super-switcher check ([0-9a-f]+-[0-9]+) ([0-9]+(?:,[0-9]+)*) (-?1) (none|[0-9,]+) (apps|localApps|windows|workspaces) ([0-9]+)$/.exec(data)
        if (check) {
          checkShortcut.request(check)
          return
        }
        var press = /^harryxu\.super-switcher press (-?1) (none|[0-9,]+) (apps|localApps|windows|workspaces) ([0-9]+)$/.exec(data)
        if (press) {
          switcherIpc.shortcutPressed(Number(press[1]), press[2], press[3], Number(press[4]))
          return
        }
        var modifier = /^harryxu\.super-switcher (hold|release) ([0-9]+)$/.exec(data)
        if (modifier) panel.handleModifierState(Number(modifier[2]), modifier[1] === "hold")
      } else if (String(event.name) === "configreloaded") {
        // A reload removes the mode's bindings. End the current session before
        // restoring them, rather than leave a visible panel with drag enabled.
        panel.cancel()
        root.clearSwitchFocus()
        root.verifiedBindingScan = ""
        Qt.callLater(root.restoreRuntimeConfig)
      } else if (String(event.name) === "submap"
                 && String(event.data) !== SwitcherKeys.submapName
                 && panel.active && panel.inputReady) {
        // Includes the compositor-side Escape fallback and external mode changes.
        panel.cancel()
      } else if (String(event.name) === "renameworkspace") {
        Qt.callLater(root.updateWorkspaces)
      } else if (String(event.name) === "openwindow") {
        // A title event may have inserted this window before it was mapped.
        Qt.callLater(root.refreshApps)
        Qt.callLater(root.refreshWindows)
      } else if (String(event.name) === "movewindowv2") {
        Qt.callLater(root.refreshApps)
      }
    }
  }

  Connections {
    target: Hyprland.toplevels
    function onValuesChanged() {
      var windows = Hyprland.toplevels.values || []
      root.recentWindows = root.recentWindows.filter(function(address) {
        for (var i = 0; i < windows.length; i++) if (windows[i].address === address) return true
        return false
      })
      root.refreshApps()
      root.refreshWindows()
    }
  }

  Connections {
    target: Hyprland.workspaces
    function onValuesChanged() { root.updateWorkspaces() }
  }

  SwitcherPanel {
    id: panel
    borderWidth: root.borderWidth
    targetScreen: root.focusedScreen()
    windowApp: root.windowSessionApp
    iconSourceFor: function(app) { return root.iconSource(app) }
    windowIconSourceFor: function(window) {
      var app = SwitcherModel.appForWindow(window, root.appEntries())
      return root.iconSource(app || { id: "", icon: "" })
    }
    onActivated: function(appId) { root.activateApp(appId) }
    onWindowActivated: function(address) { root.activateWindow(address, null, true) }
    onWorkspaceActivated: function(workspaceId) { root.activateWorkspace(workspaceId) }
    onAppScopeChanged: function(currentWorkspaceOnly) { root.setAppScope(currentWorkspaceOnly) }
    onQuitRequested: function(appId) { root.quitApp(appId) }
    onShowRequestedChanged: root.syncSubmap()
  }

  HyprlandProcess {
    id: submapControl
    property bool entering: false
    property bool readingBlur: false
    property int generation: 0
    stdout: StdioCollector { id: submapResult }
    onExited: function(exitCode, exitStatus) {
      if (exitCode !== 0 || exitStatus !== 0) {
        console.warn("Switcher: could not update Hyprland submap")
        if (panel.active) panel.cancel()
        return
      }
      if (submapControl.entering !== panel.showRequested
          || (panel.showRequested && submapControl.generation !== panel.releaseGeneration)) {
        root.syncSubmap()
      } else if (panel.showRequested) {
        panel.blurRequested = submapControl.readingBlur && submapResult.text.trim() === "true"
        panel.inputReady = true
      }
    }
  }

  // Some clients export a modal's parent shortly after the window is created.
  // Watch only briefly after an explicit quit, so its save prompt can receive
  // keyboard focus instead of staying behind the switcher's exclusive grab.
  Timer {
    interval: 100
    repeat: true
    running: root.quitRequests.length > 0
    onTriggered: root.checkQuitRequests()
  }

  // Preserve the pointer position when focusing another app or workspace.
  HyprlandProcess {
    id: cursorCapture
    command: ["hyprctl", "cursorpos"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        root.pendingCursorPosition = text.trim()
        if (!focusWithoutWarp.running) focusWithoutWarp.running = true
      }
    }
  }

  Timer {
    id: focusExpiry
    interval: 600
    onTriggered: root.expireSwitchFocus()
  }

  HyprlandProcess {
    id: focusWithoutWarp
    command: ["hyprctl", "eval", "hl.config({ cursor = { no_warps = true } })"]
    onExited: {
      if (!root.pendingFocusTarget) {
        root.pendingCursorPosition = ""
        restoreCursorWarps.restart()
        return
      }
      var target = root.pendingFocusTarget
      var switchFocus = root.pendingSwitchFocus
      root.pendingFocusTarget = ""
      root.pendingSwitchFocus = false
      if (root.pendingWorkspaceFocus) {
        // Resolve again after the asynchronous cursor capture.
        var workspaces = root.workspaceEntries()
        for (var i = 0; i < workspaces.length; i++) {
          if (workspaces[i].id !== target) continue
          Hyprland.dispatch(WorkspaceModel.focusCommand(workspaces[i].workspace))
          break
        }
      } else {
        if (switchFocus) {
          // The selected window may close or move while cursor capture runs.
          var window = root.windowForFocusTarget(target)
          var workspaceId = root.pendingAppWorkspaceId
          var allowed = workspaceId === null || (Hyprland.focusedWorkspace
            && Hyprland.focusedWorkspace.id === workspaceId && SwitcherModel.windowInWorkspace(window, workspaceId))
          if (!window || !allowed) {
            if (!root.sentSwitchFocusTargets.length) root.rememberFocus(Hyprland.activeToplevel)
            restoreCursorWarps.restart()
            return
          }
          var targets = root.sentSwitchFocusTargets
          var current = Hyprland.activeToplevel
          // Returning to the reported window can still follow an unreported switch away.
          if (targets[targets.length - 1] !== target
              && (targets.length || root.windowFocusTarget(current ? current.address : "") !== target)) {
            targets.push(target)
            focusExpiry.start()
          }
        }
        Hyprland.dispatch("hl.dsp.focus({ window = \"" + target + "\" })")
        Qt.callLater(function() { Hyprland.dispatch("hl.dsp.window.bring_to_top()") })
      }
      restoreCursorWarps.restart()
    }
  }

  Timer {
    id: restoreCursorWarps
    interval: 80
    onTriggered: {
      var position = root.pendingCursorPosition.match(/(-?\d+)\s*,\s*(-?\d+)/)
      if (position)
        Hyprland.dispatch("hl.dsp.cursor.move({ x = " + position[1] + ", y = " + position[2] + " })")
      root.pendingCursorPosition = ""
      enableCursorWarps.request()
    }
  }

  HyprlandProcess {
    id: enableCursorWarps
    property bool pending: false
    command: ["hyprctl", "eval", "hl.config({ cursor = { no_warps = false } })"]
    function request() {
      if (running) pending = true
      else running = true
    }
    onExited: {
      if (!pending) return
      pending = false
      running = true
    }
  }

  HyprlandProcess {
    id: checkShortcut
    property var pending: []
    property var checking: null
    command: ["hyprctl", "--batch", SwitcherKeys.bindingSnapshotCommand()]
    stdout: StdioCollector { id: pressBindingList }

    function request(press) {
      if (press[1] !== root.verifiedBindingScan) {
        if (press[1] === registerBindings.scan && !registerBindings.running && !listBindings.running)
          registerBindings.request()
        return
      }
      if (pending.length >= 8) return
      pending.push(press)
      if (!running) runNext()
    }
    function runNext() {
      if (!pending.length) return
      checking = pending.shift()
      running = true
    }
    onExited: function(exitCode, exitStatus) {
      var press = checking
      checking = null
      if (exitCode !== 0 || exitStatus !== 0) {
        pending = []
        return
      }
      if (press && press[1] === root.verifiedBindingScan) {
        var current = SwitcherKeys.parseBindingSnapshot(pressBindingList.text)
        if (SwitcherKeys.bindingSnapshotMatches(root.verifiedBindingSnapshot, current, press[2].split(","))) {
          switcherIpc.shortcutPressed(Number(press[3]), press[4], press[5], Number(press[6]))
        } else {
          // Check outside the compositor's key callback. A changed report yields
          // this press, then updates which of our bindings are enabled.
          root.restoreRuntimeConfig()
        }
      }
      runNext()
    }
  }

  HyprlandProcess {
    id: registerBindings
    property bool pending: false
    property string scan: ""
    property var snapshot: null
    stdout: StdioCollector { id: registrationBindingList }
    function request() {
      if (running || listBindings.running) pending = true
      else listBindings.request()
    }
    function runPending() {
      if (!pending) return
      pending = false
      listBindings.request()
    }
    onExited: function(exitCode, exitStatus) {
      var response = registrationBindingList.text
      if (!pending && exitCode === 0 && exitStatus === 0 && response.trim().endsWith("\nok")
          && SwitcherKeys.bindingSnapshotMatches(snapshot, SwitcherKeys.parseBindingSnapshot(response))) {
        // The registration batch reads the table immediately before applying.
        // Callbacks for an unconfirmed scan never reach the switcher.
        root.verifiedBindingSnapshot = snapshot
        root.verifiedBindingScan = scan
      }
      runPending()
    }
  }

  HyprlandProcess {
    id: listBindings
    property int revision: 0
    property string scan: ""
    function request() {
      scan = root.bindingOwner + "-" + (++revision)
      command = ["hyprctl", "--batch", SwitcherKeys.bindingSnapshotCommand(scan)]
      running = true
    }
    stdout: StdioCollector { id: bindingList }
    onExited: function(exitCode, exitStatus) {
      if (registerBindings.pending || exitCode !== 0 || exitStatus !== 0) {
        registerBindings.runPending()
        return
      }
      var bindings = SwitcherKeys.parseBindingSnapshot(bindingList.text)
      if (!bindings) return
      registerBindings.snapshot = bindings
      registerBindings.scan = scan
      registerBindings.command = ["hyprctl", "--batch", SwitcherKeys.bindingSnapshotCommand() + ";eval "
        + SwitcherKeys.layerSetupCommand()
        + SwitcherKeys.bindingCommand(root.appModifier, root.workspaceModifier, bindings, root.bindingOwner, scan)]
      registerBindings.running = true
    }
  }

  // Shell startup or reload hooks can reapply config bindings after us.
  Timer {
    id: bindRetry
    interval: 1500
    repeat: true
    property int attempts: 0
    onTriggered: {
      bindRetry.attempts++
      if (bindRetry.attempts > 8) bindRetry.stop()
      else if (!registerBindings.running && !listBindings.running) registerBindings.request()
    }
  }

  Component.onCompleted: {
    // Seed the focus ranks for windows that were open before the shell started.
    Hyprland.refreshToplevels()
    root.observeFocus()
    root.syncSubmap()
    root.restoreRuntimeConfig()
  }

  // Cleanup must outlive this component, but the detached helper has a deadline.
  Component.onDestruction: Quickshell.execDetached(["timeout", "--signal=KILL", "1s",
    "hyprctl", "eval", SwitcherKeys.cleanupBindingsCommand(root.bindingOwner)])
}
