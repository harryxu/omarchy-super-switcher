import QtQuick
import "IconGeometry.js" as Geometry

// Sample the native rendering once per source. Fit and center the visible
// artwork within artworkSize, ignoring transparent padding and faint shadows.
Item {
  id: root

  required property url source
  property real artworkSize: 84
  property real artworkRadius: 0
  readonly property int sampleSize: 210
  readonly property url fallbackSource: Qt.resolvedUrl("assets/default-app.svg")
  property url displaySource: String(source) ? source : root.fallbackSource
  property var bounds: Geometry.measuredBounds[String(root.displaySource)] || null
  property var grabResult: null
  property bool measuring: false
  property int measurementRevision: 0
  property bool fallbackVisible: false
  readonly property bool canMeasure: root.visible && !!root.Window.window && root.Window.window.visible
  readonly property bool showPlaceholder: root.artworkRadius > 0 && root.fallbackVisible && !root.bounds
  readonly property bool useRoundedArtwork: root.artworkRadius > 0 && !!root.bounds
    && root.GraphicsInfo.api !== GraphicsInfo.Software && root.GraphicsInfo.api !== GraphicsInfo.Unknown
  readonly property bool artworkReady: root.showPlaceholder
    ? !!placeholder.item && placeholder.item.status === Image.Ready
    : original.status === Image.Ready && (!!root.bounds || root.fallbackVisible)
  readonly property var placement: root.width > 0 ? Geometry.placement(root.bounds, root.sampleSize, root.artworkSize * root.sampleSize / root.width) : null
  readonly property size artworkExtent: root.placement
    ? Qt.size(root.bounds.width * original.width / root.sampleSize, root.bounds.height * original.height / root.sampleSize)
    : Qt.size(root.artworkSize, root.artworkSize)

  function measure() {
    if (!root.canMeasure || original.status !== Image.Ready || root.bounds || root.measuring) return
    var key = String(root.displaySource)
    var cached = Geometry.measuredBounds[key]
    if (cached) {
      if (!root.fallbackVisible) root.bounds = cached
      return
    }
    if (!sampler.available) return
    root.measuring = true
    var revision = root.measurementRevision
    // Capture Qt's actual rendering, then sample it on one fixed pixel grid.
    // Theme image providers can otherwise report different native DPRs.
    var started = original.grabToImage(function(result) {
      if (!root || !root.canMeasure || revision !== root.measurementRevision) return
      sampler.loadImage(result.url)
      root.grabResult = result
      // Item grabs can load synchronously without an imageLoaded signal.
      sampler.requestPaint()
    }, Qt.size(root.sampleSize, root.sampleSize))
    if (!started) root.measuring = false
  }

  function cancelMeasurement() {
    root.measurementRevision++
    if (root.grabResult) sampler.unloadImage(root.grabResult.url)
    root.grabResult = null
    root.measuring = false
  }

  onCanMeasureChanged: {
    if (root.canMeasure) Qt.callLater(root.measure)
    else root.cancelMeasurement()
  }

  Timer {
    interval: 120
    running: root.canMeasure && !root.artworkReady
    onTriggered: {
      // A slow image provider must not hold the whole row offscreen.
      if (root.artworkRadius <= 0 && original.status !== Image.Ready) root.displaySource = root.fallbackSource
      root.fallbackVisible = true
    }
  }

  Item {
    anchors.fill: parent
    // Take the measurement from the image itself while its parent is transparent.
    opacity: root.artworkReady && !root.showPlaceholder && !root.useRoundedArtwork ? 1 : 0

    Image {
      id: original
      width: root.placement ? root.width * root.placement.scale : root.artworkSize
      height: root.placement ? root.height * root.placement.scale : root.artworkSize
      x: root.placement ? root.placement.x * root.width / root.sampleSize : (root.width - width) / 2
      y: root.placement ? root.placement.y * root.height / root.sampleSize : (root.height - height) / 2
      source: root.displaySource
      sourceSize: Qt.size(root.sampleSize, root.sampleSize)
      fillMode: Image.PreserveAspectFit
      cache: true
      onStatusChanged: {
        if (status === Image.Ready) Qt.callLater(root.measure)
        else if (status === Image.Error && source !== root.fallbackSource)
          root.displaySource = root.fallbackSource
      }
    }
  }

  Loader {
    anchors.fill: parent
    active: root.useRoundedArtwork
    visible: root.artworkReady

    sourceComponent: ShaderEffect {
      // Sample the same texture as the Image directly at the window's resolution.
      property Item source: original
      property size itemSize: Qt.size(width, height)
      property rect imageRect: Qt.rect(original.x + Math.floor((original.width - original.paintedWidth) / 2),
        original.y + Math.floor((original.height - original.paintedHeight) / 2),
        original.paintedWidth, original.paintedHeight)
      property size artworkExtent: root.artworkExtent
      property real cornerRadius: Math.min(root.artworkRadius, artworkExtent.width / 2, artworkExtent.height / 2)
      fragmentShader: Qt.resolvedUrl("assets/rounded-icon.frag.qsb")
    }
  }

  Loader {
    id: placeholder
    anchors.centerIn: parent
    // The built-in icon has a 240px visible square in a 256px canvas.
    width: root.artworkSize * 256 / 240
    height: width
    active: root.showPlaceholder

    sourceComponent: Image {
      source: root.fallbackSource
      sourceSize: original.sourceSize
    }
  }

  Canvas {
    id: sampler
    // Keep the item, viewport, and pixel grid the same size. Scaling a 210px
    // canvas into the smaller icon item changes the sampled alpha bounds on
    // HiDPI displays and consequently enlarges and offsets the visible icon.
    width: root.sampleSize
    height: root.sampleSize
    opacity: 0
    visible: !root.bounds
    canvasSize: Qt.size(root.sampleSize, root.sampleSize)
    renderTarget: Canvas.Image
    contextType: "2d"
    onAvailableChanged: if (available) Qt.callLater(root.measure)
    onImageLoaded: requestPaint()
    onPaint: sample()
    function sample() {
      if (!root.canMeasure || !root.grabResult || !isImageLoaded(root.grabResult.url)) return
      var ctx = getContext("2d")
      ctx.clearRect(0, 0, root.sampleSize, root.sampleSize)
      ctx.drawImage(root.grabResult.url, 0, 0, root.sampleSize, root.sampleSize)
      var bounds = Geometry.alphaBounds(ctx.getImageData(0, 0, root.sampleSize, root.sampleSize).data, root.sampleSize, root.sampleSize)
      ctx.clearRect(0, 0, root.sampleSize, root.sampleSize)
      unloadImage(root.grabResult.url)
      root.grabResult = null
      root.measuring = false
      // A late measurement can help the next open without resizing this icon.
      if (bounds) Geometry.measuredBounds[String(root.displaySource)] = bounds
      if (!root.fallbackVisible) {
        if (bounds) root.bounds = bounds
        else root.fallbackVisible = true
      }
    }
  }

  onDisplaySourceChanged: {
    root.cancelMeasurement()
    root.bounds = Geometry.measuredBounds[String(root.displaySource)] || null
    root.fallbackVisible = false
    Qt.callLater(root.measure)
  }
  onSourceChanged: root.displaySource = String(source) ? source : root.fallbackSource
}
