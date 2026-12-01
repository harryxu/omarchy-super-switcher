import QtQuick
import Quickshell
import Quickshell.Hyprland
import Quickshell.Io
import Quickshell.Wayland
import qs.Commons as Commons
import qs.Ui as Ui
import "SwitcherKeys.js" as SwitcherKeys
import "PanelBlur.js" as PanelBlur

// All modes share the same input grab and physical-modifier release tracking.
//
// Hyprland consumes the global/submap cycle bindings. While visible, the panel
// grabs the keyboard for modifier release, Escape, Enter, and arrow keys.
PanelWindow {
  id: root

  property bool active: false
  // A pending selection can cycle and activate without mapping the window.
  property bool showRequested: false
  property bool inputReady: false
  property string mode: "apps"
  readonly property bool appMode: root.mode === "apps"
  readonly property bool windowMode: root.mode === "windows"
  readonly property bool workspaceMode: root.mode === "workspaces"
  property var windowApp: null
  property bool workspaceLivePreview: false
  property var apps: []
  property int selectedIndex: -1
  property int releaseGeneration: 0
  property int modifierQueryRevision: 0
  property bool modifierQueryPending: false
  property var heldModifierKeys: []
  property int shortcutPress: 0
  property int shortcutStep: 1
  property bool contentRevealed: false
  property int appContentFrames: 0
  property bool surfacesReady: false
  property ShellScreen targetScreen: null
  property ShellScreen placementScreen: null
  property bool changingScreen: false
  readonly property bool panelRequested: root.surfacesReady && !root.changingScreen && root.showRequested
  readonly property bool surfaceRevealed: root.visible && root.contentRevealed
  readonly property bool keyboardReady: root.active && root.inputReady && keyCatcher.activeFocus && keyCatcher.Window.active
  readonly property real screenWidth: root.screen ? root.screen.width : 0
  readonly property real naturalWidth: root.apps.length ? root.apps.length * root.slotWidth + (root.apps.length - 1) * root.slotSpacing + 2 * root.sidePadding : 0
  readonly property real surfaceWidth: Math.min(root.naturalWidth, Math.max(0, root.screenWidth - 2 * root.screenMargin))
  property var iconSourceFor: function(app) { return "" }
  property var windowIconSourceFor: function(window) { return "" }

  // Icons and previews use the same centered row, with wider slots for previews.
  readonly property int iconSize: root.slotWidth
  property int artworkSize: 76
  property int slotWidth: root.appMode ? 96 : Math.min(256, Math.max(1, root.screenWidth - 2 * (root.screenMargin + root.sidePadding)))
  property int slotSpacing: root.appMode ? 12 : 16
  property int sidePadding: 24
  readonly property real rowHeight: root.appMode ? root.iconSize : root.slotWidth * 10 / 16 + 40
  readonly property real surfaceHeight: root.rowHeight + 2 * root.verticalPadding + root.windowHeaderHeight
  property int surfaceRadius: root.appMode ? 56 : 36
  property string backgroundMode: "system"
  property int borderWidth: -1
  property bool systemBlurEnabled: false
  readonly property bool blurRequested: root.backgroundMode === "blur"
    || (root.backgroundMode === "system" && root.systemBlurEnabled)
  property real backgroundTransparency: root.blurRequested ? 50 : (root.appMode ? 27 : 21)
  readonly property real backgroundOpacity: 1 - Math.max(0, Math.min(100, root.backgroundTransparency)) / 100
  readonly property bool blurEnabled: root.blurRequested && root.backgroundOpacity > 0 && root.backgroundOpacity < 1
  readonly property real tintOpacity: root.blurRequested ? root.backgroundOpacity * root.backgroundOpacity : root.backgroundOpacity
  property int selectionRadius: 20
  property int screenMargin: 32
  // Equal space above and below the icons; the name lives in the lower inset.
  property int verticalPadding: root.appMode ? 32 : 24
  property int labelHeight: 24
  property int labelMargin: 12
  readonly property int labelFontSize: 13
  readonly property int windowHeaderHeight: root.windowMode && root.windowApp ? root.labelHeight : 0

  signal activated(string appId, string appName)
  signal windowActivated(string address)
  signal workspaceActivated(string workspaceId)
  signal appScopeChanged(bool currentWorkspaceOnly)
  signal quitRequested(string appId)

  function iconSource(app) {
    var src = root.iconSourceFor(app)
    if (!src) return ""
    if (String(src).indexOf("/") === 0) return Commons.Util.fileUrl(src)
    if (String(src).indexOf("file:") === 0 || String(src).indexOf("image:") === 0) return src
    return Quickshell.iconPath(src, true)
  }

  onKeyboardReadyChanged: if (root.keyboardReady) root.checkModifierReleased()
  onReleaseGenerationChanged: {
    root.modifierQueryPending = false
    root.shortcutPress = 0
    shortcutRepeat.stop()
  }

  function checkModifierReleased() {
    if (!root.keyboardReady) return
    // Recheck after the focus handoff, then on subsequent key releases.
    root.modifierQueryRevision++
    if (releaseCheck.running) root.modifierQueryPending = true
    else root.startModifierQuery()
  }

  function startModifierQuery() {
    root.modifierQueryPending = false
    if (!root.keyboardReady) return
    releaseCheck.generation = root.releaseGeneration
    releaseCheck.command = ["hyprctl", "eval", SwitcherKeys.releaseCommand(root.heldModifierKeys,
      releaseCheck.generation, root.appMode, root.modifierQueryRevision)]
    releaseCheck.running = true
  }

  HyprlandProcess {
    id: releaseCheck
    property int generation: 0
    onExited: function(exitCode, exitStatus) {
      if (generation === root.releaseGeneration && (exitCode !== 0 || exitStatus !== 0)) {
        root.cancel()
      } else if (root.modifierQueryPending) {
        root.startModifierQuery()
      }
    }
  }

  function handleModifierState(generation, held) {
    if (!root.active || generation !== root.releaseGeneration) return
    if (held) root.showRequested = true
    else root.activateSelected()
  }

  SwitcherIpcHandler {
    target: "harryxu.super-switcher.switcher"
    function acceptRelease(generation: int): void { root.handleModifierState(generation, false) }
    function acceptHold(generation: int): void { root.handleModifierState(generation, true) }
    // The socket passes text, which QML would coerce from "false" to true.
    function acceptAppScope(generation: int, revision: int, currentWorkspaceOnly: string): void {
      if (root.active && root.appMode && generation === root.releaseGeneration
          && revision === root.modifierQueryRevision
          && (currentWorkspaceOnly === "true" || currentWorkspaceOnly === "false"))
        root.appScopeChanged(currentWorkspaceOnly === "true")
    }
  }

  function checkPendingHold() {
    if (!root.active || root.showRequested || !root.heldModifierKeys.length || holdCheck.running) return
    holdCheck.generation = root.releaseGeneration
    holdCheck.command = ["hyprctl", "eval", SwitcherKeys.pendingCommand(root.heldModifierKeys, holdCheck.generation)]
    holdCheck.running = true
  }

  HyprlandProcess {
    id: holdCheck
    property int generation: 0
    onExited: function(exitCode, exitStatus) {
      if (generation !== root.releaseGeneration) root.checkPendingHold()
      else if (exitCode !== 0 || exitStatus !== 0) root.cancel()
    }
  }

  function repeatShortcut(step, press) {
    shortcutRepeat.stop()
    shortcutRepeat.interval = 300
    root.shortcutPress = press
    root.shortcutStep = step < 0 ? -1 : 1
    root.scheduleShortcutRepeat()
  }

  function canRepeatShortcut() {
    var nextIndex = root.selectedIndex + root.shortcutStep
    return root.active && root.visible && root.shortcutPress > 0
      && nextIndex >= 0 && nextIndex < root.apps.length
  }

  function scheduleShortcutRepeat() {
    if (root.canRepeatShortcut() && !shortcutRepeat.running && !shortcutCheck.running)
      shortcutRepeat.start()
  }

  Timer {
    id: shortcutRepeat
    onTriggered: {
      if (!root.canRepeatShortcut()) return
      shortcutCheck.generation = root.releaseGeneration
      shortcutCheck.press = root.shortcutPress
      shortcutCheck.command = ["hyprctl", "repl", SwitcherKeys.shortcutHeldCommand(shortcutCheck.press)]
      shortcutCheck.running = true
    }
  }

  HyprlandProcess {
    id: shortcutCheck
    property int generation: 0
    property int press: 0
    stdout: StdioCollector { id: shortcutResult }
    onExited: function(exitCode, exitStatus) {
      // A new shortcut press can replace a repeat within the same panel session.
      if (generation === root.releaseGeneration && press === root.shortcutPress) {
        if (exitCode !== 0 || exitStatus !== 0 || shortcutResult.text.trim() !== "true"
            || !root.canRepeatShortcut()) {
          root.shortcutPress = 0
          return
        }
        if (root.shortcutStep > 0) root.next(); else root.prev()
        if (!root.canRepeatShortcut()) root.shortcutPress = 0
        shortcutRepeat.interval = 60
      }
      Qt.callLater(root.scheduleShortcutRepeat)
    }
  }

  function open(list, initialIndex, heldKeys, mode) {
    pointerGate.reset()
    root.releaseGeneration++
    root.showRequested = false
    root.mode = mode || "apps"
    root.heldModifierKeys = heldKeys || []
    root.apps = list || []
    root.selectedIndex = initialIndex >= 0 && initialIndex < root.apps.length ? initialIndex : 0
    root.active = true
    // Modifier release can beat the IPC handoff. Commit immediately if no
    // modifier is held.
    if (!root.heldModifierKeys.length) root.activateSelected()
    else root.checkPendingHold()
  }

  function next() {
    if (root.apps.length === 0) return
    pointerGate.reset()
    root.selectedIndex = (root.selectedIndex + 1) % root.apps.length
  }

  function prev() {
    if (root.apps.length === 0) return
    pointerGate.reset()
    root.selectedIndex = (root.selectedIndex - 1 + root.apps.length) % root.apps.length
  }

  function cancel() {
    root.releaseGeneration++
    root.active = false
    root.showRequested = false
    root.apps = []
    root.selectedIndex = -1
  }

  function activateSelected() {
    if (root.selectedIndex < 0 || root.selectedIndex >= root.apps.length) {
      root.cancel()
      return
    }
    var app = root.apps[root.selectedIndex]
    var id = app.id
    var name = app.name
    var mode = root.mode
    root.cancel()
    if (mode === "workspaces") root.workspaceActivated(id)
    else if (mode === "windows") root.windowActivated(id)
    else root.activated(id, name)
  }

  function quitSelected() {
    if (!root.active || !root.appMode || root.selectedIndex < 0 || root.selectedIndex >= root.apps.length) return
    root.quitRequested(root.apps[root.selectedIndex].id)
  }

  function revealContentIfReady() {
    if (!root.visible || root.contentRevealed || appRow.width <= 0) return
    // The initial scroll to the selected tile can land after the first layout.
    var selected = appRow.itemAtIndex(root.selectedIndex)
    if (!selected || !selected.contentReady || selected.x >= appRow.contentX + appRow.width
        || selected.x + selected.width <= appRow.contentX) return
    // ListView only creates delegates near the viewport. Wait for the tiles
    // that intersect it, including any partial tiles at its edges.
    var stride = root.slotWidth + root.slotSpacing
    var left = appRow.contentX - appRow.originX
    var first = Math.max(0, Math.floor((left + root.slotSpacing) / stride))
    var end = Math.min(appRow.count, Math.ceil((left + appRow.width) / stride))
    if (first >= end) return
    for (var i = first; i < end; i++) {
      var tile = appRow.itemAtIndex(i)
      if (!tile || !tile.contentReady) return
    }
    previewDeadline.stop()
    root.contentRevealed = true
  }

  Timer {
    id: previewDeadline
    interval: 180
    onTriggered: if (root.visible) root.contentRevealed = true
  }

  onTargetScreenChanged: {
    // Unmap both surfaces before Qt recreates their Wayland windows on a new output.
    root.changingScreen = true
    Qt.callLater(root.placeSurfaces)
  }

  function placeSurfaces() {
    root.placementScreen = root.targetScreen
    root.changingScreen = false
  }

  Component.onCompleted: Qt.callLater(function() { root.surfacesReady = true })

  // Map the backdrop first so the compositor stacks the interactive surface above it.
  visible: root.panelRequested && root.inputReady && (!root.blurEnabled || (!!backdropLoader.item && backdropLoader.item.backingWindowVisible))
  onVisibleChanged: {
    if (root.visible) {
      // Take keyboard focus immediately so release works during capture.
      keyCatcher.forceActiveFocus()
      root.scheduleShortcutRepeat()
      if (!root.appMode) previewDeadline.restart()
      Qt.callLater(appRow.revealSelection)
    } else {
      shortcutRepeat.stop()
      previewDeadline.stop()
      root.contentRevealed = false
      root.appContentFrames = 0
    }
  }
  // A swap already in flight can still contain the transparent staging frame.
  // Let the compositor receive a complete foreground buffer before enabling blur.
  Connections {
    target: root.contentItem.Window.window
    enabled: root.appMode && root.blurEnabled && root.surfaceRevealed && root.appContentFrames < 2
    function onFrameSwapped() {
      root.appContentFrames++
      if (root.appContentFrames === 1) target.update()
    }
  }
  onSurfaceWidthChanged: pointerGate.reset()
  onSurfaceHeightChanged: pointerGate.reset()

  color: "transparent"
  screen: root.placementScreen
  exclusionMode: ExclusionMode.Ignore
  WlrLayershell.layer: WlrLayer.Overlay
  WlrLayershell.namespace: "harryxu-super-switcher"
  WlrLayershell.keyboardFocus: root.visible ? WlrKeyboardFocus.Exclusive : WlrKeyboardFocus.None
  implicitWidth: Math.max(1, Math.ceil(root.surfaceWidth))
  implicitHeight: Math.max(1, Math.ceil(root.surfaceHeight))
  mask: Region { item: root.surfaceRevealed ? switcherSurface : null }

  Loader {
    id: backdropLoader
    // Prepare the click-through backdrop while Hyprland sets up the keyboard submap.
    // Recreate the attached opacity object along with its Wayland surface.
    active: root.panelRequested && root.blurEnabled && (root.backgroundMode === "blur" || root.inputReady)

    sourceComponent: PanelWindow {
      id: backdrop

      // Share the placement inputs so the compositor gives both layers the same origin.
      screen: root.placementScreen
      anchors: root.anchors
      margins: root.margins
      implicitWidth: root.implicitWidth
      implicitHeight: root.implicitHeight
      exclusionMode: ExclusionMode.Ignore
      color: "transparent"
      WlrLayershell.layer: WlrLayer.Overlay
      WlrLayershell.namespace: root.backgroundMode === "blur"
        ? PanelBlur.backdropNamespace : "harryxu-super-switcher-system-backdrop"
      WlrLayershell.keyboardFocus: WlrKeyboardFocus.None
      mask: Region {}
      visible: true

      readonly property bool blurRegionActive: root.panelRequested && root.blurEnabled && root.surfaceRevealed
        && backdropRegion.width > 0 && backdropRegion.height > 0
        && backdropRegion.x < width && backdropRegion.y < height
        && backdropRegion.x + backdropRegion.width > 0 && backdropRegion.y + backdropRegion.height > 0
      readonly property real blurOpacity: {
        if (!blurRegionActive) return 0
        // Keep full blur until the last 15 percentage points of transparency.
        var clear = Math.max(0, 1 - root.backgroundOpacity / 0.15)
        return 1 - clear * clear
      }

      readonly property bool foregroundReady: !root.appMode || root.appContentFrames >= 2
      BackgroundEffect.blurRegion: foregroundReady && blurRegionActive ? backdropRegion : null
      HyprlandWindow.opacity: foregroundReady ? blurOpacity : 0

      Region {
        id: backdropRegion

        // Keep the integer blur boundary under the antialiased outline.
        x: Math.ceil(switcherSurface.x + 1)
        y: Math.ceil(switcherSurface.y + 1)
        width: Math.max(0, Math.floor(switcherSurface.x + switcherSurface.width - 1) - x)
        height: Math.max(0, Math.floor(switcherSurface.y + switcherSurface.height - 1) - y)
        radius: Math.max(0, Math.ceil(switcherSurface.radius) - 1)
      }
    }
  }

  Ui.PointerMoveGate {
    id: pointerGate
    // Filtering changes the centered surface's size and position. Compare
    // pointer motion in window coordinates so that resize is not a hover move.
    referenceItem: switcherSurface.parent
  }

  // Centered switcher surface.
  Rectangle {
    id: switcherSurface
    readonly property real blurOpacity: backdropLoader.item ? backdropLoader.item.blurOpacity : 0
    readonly property bool roundedGlass: radius > 0 && blurOpacity > 0
    readonly property color themeBackground: Commons.Color.background
    readonly property bool lightBackground: 0.2126 * themeBackground.r + 0.7152 * themeBackground.g + 0.0722 * themeBackground.b >= 0.5
    readonly property color baseColor: lightBackground ? "#ffffff" : "#000000"

    anchors.horizontalCenter: parent.horizontalCenter
    anchors.verticalCenter: parent.verticalCenter
    width: root.surfaceWidth
    height: root.surfaceHeight
    radius: root.surfaceRadius
    color: Commons.Util.alpha(baseColor, root.tintOpacity)
    border.color: {
      if (roundedGlass) {
        // Mix the base color with neutral gray and cover the hard blur boundary.
        var opacity = root.backgroundOpacity
        var gray = baseColor.r * opacity + 0.73 * (1 - opacity)
        return Qt.rgba(gray, gray, gray, 1)
      }
      return Commons.Util.alpha(Commons.Color.foreground, 0.20 * Math.min(1, root.backgroundOpacity / 0.9))
    }
    border.width: root.borderWidth >= 0 ? root.borderWidth : (roundedGlass ? 2 : 1)
    antialiasing: radius > 0
    opacity: root.surfaceRevealed ? (root.active ? 1 : 0.96) : 0

    Loader {
      active: root.surfaceRevealed && root.windowHeaderHeight > 0
      anchors.horizontalCenter: parent.horizontalCenter
      y: root.verticalPadding / 2
      height: root.windowHeaderHeight

      sourceComponent: Row {
        id: appHeader
        spacing: 6

        SwitcherIcon {
          id: headerIcon
          anchors.verticalCenter: parent.verticalCenter
          width: root.labelFontSize
          height: width
          artworkSize: width
          source: root.windowApp ? root.iconSource(root.windowApp) : ""
        }

        Text {
          width: Math.min(implicitWidth, Math.max(0, switcherSurface.width - 2 * root.sidePadding - headerIcon.width - appHeader.spacing))
          height: appHeader.height
          text: root.windowApp ? String(root.windowApp.name || root.windowApp.id || "") : ""
          textFormat: Text.PlainText
          verticalAlignment: Text.AlignVCenter
          elide: Text.ElideRight
          color: Commons.Color.foreground
          font.family: Commons.Style.fontFamily
          font.pixelSize: root.labelFontSize
          font.weight: Font.DemiBold
        }
      }
    }

    ListView {
      id: appRow
      anchors.horizontalCenter: parent.horizontalCenter
      y: root.verticalPadding + root.windowHeaderHeight
      width: Math.max(0, parent.width - 2 * root.sidePadding)
      height: root.rowHeight
      orientation: ListView.Horizontal
      spacing: root.slotSpacing
      clip: root.naturalWidth > root.surfaceWidth
      boundsBehavior: Flickable.StopAtBounds
      keyNavigationEnabled: false
      currentIndex: count > 0 ? root.selectedIndex : -1
      // Prepare icons during keyboard setup after a confirmed hold. Previews need a mapped window.
      model: (root.appMode ? root.panelRequested : root.visible) ? root.apps : []

      function revealSelection() {
        if (currentIndex >= 0 && currentIndex < count)
          positionViewAtIndex(currentIndex, ListView.Contain)
        root.revealContentIfReady()
      }
      onCurrentIndexChanged: Qt.callLater(appRow.revealSelection)
      onCountChanged: Qt.callLater(appRow.revealSelection)
      onWidthChanged: Qt.callLater(appRow.revealSelection)
      onContentXChanged: if (!root.contentRevealed) Qt.callLater(root.revealContentIfReady)

      delegate: Item {
        id: entryTile
        required property var modelData
        required property int index
        readonly property bool selected: root.selectedIndex === entryTile.index
        readonly property real artworkWidth: iconLoader.item ? iconLoader.item.artworkExtent.width : root.artworkSize
        readonly property var window: root.windowMode && entryTile.modelData ? entryTile.modelData.window : null
        readonly property bool contentReady: root.appMode ? !!iconLoader.item && iconLoader.item.artworkReady
          : !!previewLoader.item && previewLoader.item.ready
        onContentReadyChanged: if (!root.contentRevealed) Qt.callLater(root.revealContentIfReady)

        width: root.slotWidth
        height: root.rowHeight

        // Highlight the entry selected by keyboard or pointer.
        Rectangle {
          anchors.centerIn: parent
          width: root.slotWidth
          height: root.rowHeight
          radius: root.appMode ? root.selectionRadius : 16
          color: Commons.Util.alpha(switcherSurface.lightBackground ? "#000000" : "#ffffff",
            root.appMode ? 0.36 : 0.16)
          visible: entryTile.selected
        }

        Loader {
          id: iconLoader
          active: root.appMode
          anchors.horizontalCenter: parent.horizontalCenter
          anchors.verticalCenter: parent.verticalCenter
          width: root.iconSize
          height: root.iconSize
          sourceComponent: SwitcherIcon {
            source: root.iconSource(entryTile.modelData)
            artworkSize: root.artworkSize
            artworkRadius: 8
          }
        }

        Loader {
          id: previewLoader
          active: !root.appMode
          x: 8
          y: 8
          width: parent.width - 16
          height: parent.height - 44
          sourceComponent: root.windowMode ? windowPreview : workspacePreview
        }

        Component {
          id: workspacePreview
          WorkspacePreview {
            workspace: entryTile.modelData ? entryTile.modelData.workspace || null : null
            iconSourceFor: root.windowIconSourceFor
            live: root.workspaceLivePreview
          }
        }

        Component {
          id: windowPreview
          WindowPreview {
            window: entryTile.window
          }
        }

        Text {
          readonly property var entry: entryTile.modelData
          visible: root.workspaceMode || (root.windowMode && entryTile.selected)
          x: 8
          y: parent.height - 32
          width: parent.width - 16
          height: 24
          text: (entryTile.window ? entryTile.window.title : "") || (entry ? String(entry.name || entry.id || "") : "")
          textFormat: Text.PlainText
          horizontalAlignment: Text.AlignHCenter
          verticalAlignment: Text.AlignVCenter
          elide: Text.ElideRight
          maximumLineCount: 1
          color: Commons.Color.foreground
          font.family: Commons.Style.fontFamily
          font.pixelSize: root.labelFontSize
          font.weight: entryTile.selected ? Font.DemiBold : Font.Medium
        }

        MouseArea {
          id: pointerArea
          anchors.fill: parent
          enabled: root.surfaceRevealed
          hoverEnabled: true
          cursorShape: Qt.PointingHandCursor
          // Mapping the panel or scrolling the row can put a tile underneath
          // a stationary pointer. Only actual movement should replace the
          // keyboard selection, especially during a quick Alt+Tab release.
          onEntered: {
            if (pointerGate.moved(pointerArea, { x: mouseX, y: mouseY }))
              root.selectedIndex = index
          }
          onPositionChanged: function(mouse) {
            if (pointerGate.moved(pointerArea, mouse)) root.selectedIndex = index
          }
          onClicked: {
            root.selectedIndex = index
            root.activateSelected()
          }
        }
      }
    }

    Text {
      id: selectedAppLabel
      readonly property var app: root.selectedIndex >= 0 && root.selectedIndex < root.apps.length ? root.apps[root.selectedIndex] : null
      readonly property Item firstTile: appRow.contentItem.children.find(tile => tile.index === 0) || null
      readonly property Item lastTile: appRow.contentItem.children.find(tile => tile.index === appRow.count - 1) || null
      readonly property real contentLeft: appRow.x - appRow.contentX
      readonly property real iconCenter: appRow.currentItem
        ? contentLeft + appRow.currentItem.x + appRow.currentItem.width / 2 : appRow.x + appRow.width / 2
      readonly property real panelMargin: Math.min(root.labelMargin, switcherSurface.width / 2)
      readonly property real leftLimit: firstTile
        ? Math.max(panelMargin, contentLeft + firstTile.x + (firstTile.width - firstTile.artworkWidth) / 2)
        : panelMargin
      readonly property real rightLimit: lastTile
        ? Math.min(switcherSurface.width - panelMargin, contentLeft + lastTile.x + (lastTile.width + lastTile.artworkWidth) / 2)
        : switcherSurface.width - panelMargin
      readonly property real centeredX: iconCenter - width / 2
      text: nameMetrics.text
      textFormat: Text.PlainText
      visible: root.appMode && !!app && !!appRow.currentItem
      // Center the measured text and only shift it when it crosses an end of the row.
      width: Math.max(0, Math.min(Math.ceil(nameMetrics.advanceWidth), 200, rightLimit - leftLimit))
      height: root.labelHeight
      x: Math.max(leftLimit, Math.min(centeredX, rightLimit - width))
      y: appRow.y + appRow.height + (root.verticalPadding - height) / 2
      horizontalAlignment: appRow.count === 1 ? Text.AlignHCenter
        : centeredX < leftLimit ? Text.AlignLeft
        : centeredX + width > rightLimit ? Text.AlignRight : Text.AlignHCenter
      verticalAlignment: Text.AlignVCenter
      elide: Text.ElideRight
      maximumLineCount: 1
      color: Commons.Color.foreground
      font.family: Commons.Style.fontFamily
      font.pixelSize: root.labelFontSize
      font.weight: Font.Medium

      TextMetrics {
        id: nameMetrics
        text: selectedAppLabel.app ? String(selectedAppLabel.app.name || selectedAppLabel.app.id || "") : ""
        font: selectedAppLabel.font
      }
    }

    Item {
      id: keyCatcher
      anchors.fill: parent
      focus: true
      Keys.priority: Keys.BeforeItem
      Keys.onPressed: function(event) {
        if (event.key === Qt.Key_Q) {
          // Holding Q must not quit successive apps as the list shrinks.
          if (!event.isAutoRepeat) root.quitSelected()
          event.accepted = true; return
        }
        if (event.key === Qt.Key_A && root.appMode) {
          if (!event.isAutoRepeat) {
            root.modifierQueryRevision++
            root.appScopeChanged(true)
          }
          event.accepted = true; return
        }
        if (event.key === Qt.Key_Escape) {
          root.cancel(); event.accepted = true; return
        }
        if (event.key === Qt.Key_Tab || event.key === Qt.Key_Backtab) {
          // Hyprland's submap bindings drive navigation; do not double-step.
          event.accepted = true; return
        }
        if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) {
          root.activateSelected(); event.accepted = true; return
        }
        if (event.key === Qt.Key_Left) {
          root.prev(); event.accepted = true; return
        }
        if (event.key === Qt.Key_Right) {
          root.next(); event.accepted = true; return
        }
      }
      Keys.onReleased: function(event) {
        // A modifier held before focus can arrive as key 0. Its physical
        // position can also be Alt after a per-device Alt/Win swap. Check
        // the keys captured by the actual shortcut instead of guessing from
        // this event's symbol or scan code. Tab/Shift release must not accept.
        if (!event.isAutoRepeat) root.checkModifierReleased()
      }
    }
  }
}
