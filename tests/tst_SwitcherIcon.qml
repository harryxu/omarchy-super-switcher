import QtQuick
import QtTest
import ".."
import "../IconGeometry.js" as Geometry

TestCase {
  id: testCase
  name: "SwitcherIconRendering"
  when: windowShown
  visible: true
  width: 512
  height: 512

  Component {
    id: iconComponent
    SwitcherIcon {}
  }

  Component {
    id: iconWindow
    Window {
      id: host
      width: 160
      height: 160
      visible: false
      property alias icon: sample
      property int hiddenAttempts: 0
      property bool closeOnGrab: false
      property bool closedOnGrab: false

      SwitcherIcon {
        id: sample
        width: 96
        height: 96
        source: Qt.resolvedUrl("fixtures/icon-padded.svg")
        onMeasuringChanged: if (measuring && !host.visible) host.hiddenAttempts++
        onGrabResultChanged: if (grabResult && host.closeOnGrab) {
          host.closeOnGrab = false
          host.hide()
          host.closedOnGrab = true
        }
      }
    }
  }

  Canvas {
    id: capture
    width: 210
    height: 210
    opacity: 0
    property var result: null
    property var bounds: null
    property var pixels: null
    onImageLoaded: requestPaint()
    onPaint: {
      if (!result || !isImageLoaded(result.url)) return
      var ctx = getContext("2d")
      ctx.clearRect(0, 0, width, height)
      ctx.drawImage(result.url, 0, 0, width, height)
      pixels = ctx.getImageData(0, 0, width, height).data
      bounds = Geometry.alphaBounds(pixels, width, height)
      unloadImage(result.url)
      result = null
    }
  }

  function renderedBounds(icon) {
    capture.bounds = null
    verify(icon.grabToImage(function(result) {
      capture.result = result
      capture.loadImage(result.url)
      capture.requestPaint()
    }, Qt.size(210, 210)))
    tryVerify(function() { return capture.bounds !== null }, 3000)
    return capture.bounds
  }

  function test_emptySource() {
    var icon = createTemporaryObject(iconComponent, testCase, {
      width: 96, height: 96, source: ""
    })
    verify(icon !== null)
    tryVerify(function() { return icon.bounds !== null }, 3000)
    verify(String(icon.displaySource).endsWith("/assets/default-app.svg"))
    verify(renderedBounds(icon) !== null)
    icon.source = Qt.resolvedUrl("fixtures/icon-solid.svg")
    tryVerify(function() { return icon.bounds !== null }, 3000)
    icon.source = ""
    verify(icon.bounds !== null, "A source change must immediately reuse the fallback icon's cached size")
    verify(String(icon.displaySource).endsWith("/assets/default-app.svg"))
    verify(renderedBounds(icon) !== null)
  }

  function test_lateMeasurementKeepsVisibleFallbackSize() {
    var source = Qt.resolvedUrl("fixtures/icon-padded.svg")
    delete Geometry.measuredBounds[String(source)]
    var icon = createTemporaryObject(iconComponent, testCase, { width: 96, height: 96, source: source })
    verify(icon !== null)
    verify(!icon.artworkReady)

    // Simulate the deadline firing before the first measurement completes.
    icon.fallbackVisible = true
    verify(icon.artworkReady)
    tryVerify(function() { return !!Geometry.measuredBounds[String(source)] }, 3000)
    compare(icon.bounds, null)
    var bounds = renderedBounds(icon)
    fuzzyCompare(Math.max(bounds.width, bounds.height) * 96 / 210, 56, 2)
  }

  function makeColdIconWindow() {
    delete Geometry.measuredBounds[String(Qt.resolvedUrl("fixtures/icon-padded.svg"))]
    var window = createTemporaryObject(iconWindow, testCase)
    verify(window !== null)
    return window
  }

  function test_hiddenWindowWaitsForMapping() {
    var window = makeColdIconWindow()
    wait(70)
    compare(window.hiddenAttempts, 0)
    compare(window.icon.bounds, null)
    window.show()
    tryVerify(function() { return !!window.icon.bounds }, 3000)
  }

  function test_closeDiscardsUnsampledGrabAndReopeningRetries() {
    var window = makeColdIconWindow()
    window.closeOnGrab = true
    window.show()
    tryVerify(function() { return window.closedOnGrab }, 3000)
    compare(window.icon.grabResult, null)
    verify(Geometry.measuredBounds[String(window.icon.displaySource)] === undefined)
    window.show()
    tryVerify(function() { return !!window.icon.bounds }, 3000)
  }

  function test_blankGrabDoesNotPopulateCache() {
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="210" height="210"/>'
    var source = "data:image/svg+xml," + encodeURIComponent(svg)
    for (var pass = 0; pass < 2; pass++) {
      var icon = createTemporaryObject(iconComponent, testCase, { width: 96, height: 96, source: source })
      verify(icon !== null)
      tryVerify(function() { return icon.artworkReady && !icon.measuring }, 3000)
      compare(icon.displaySource, icon.source)
      compare(icon.bounds, null)
      verify(Geometry.measuredBounds[String(icon.source)] === undefined)
      icon.destroy()
    }
  }

  function test_artwork_data() {
    return [
      { tag: "solid-96", file: "icon-solid.svg", size: 96 },
      { tag: "padded-96", file: "icon-padded.svg", size: 96 },
      { tag: "solid-105", file: "icon-solid.svg", size: 105 },
      { tag: "padded-105", file: "icon-padded.svg", size: 105 },
      { tag: "narrow-96", file: "icon-narrow.svg", size: 96 }
    ]
  }

  function test_artwork(data) {
    var source = Qt.resolvedUrl("fixtures/" + data.file)
    // Each row exercises cold sampling, then reopening from the shared cache.
    delete Geometry.measuredBounds[String(source)]
    for (var pass = 0; pass < 2; pass++) {
      var icon = createTemporaryObject(iconComponent, testCase, {
        width: data.size, height: data.size, source: source
      })
      verify(icon !== null)
      if (pass === 0) verify(!icon.artworkReady, "Cold artwork waits for its fitted size")
      else verify(icon.bounds !== null, "Cached artwork must have its fitted size immediately")
      tryVerify(function() { return icon.bounds !== null }, 3000)
      verify(icon.artworkReady)
      if (data.file === "icon-solid.svg") {
        compare(icon.bounds.x, 0)
        compare(icon.bounds.y, 0)
        compare(icon.bounds.width, 210)
        compare(icon.bounds.height, 210)
      } else if (data.file === "icon-padded.svg") {
        fuzzyCompare(icon.bounds.x, 12, 1)
        fuzzyCompare(icon.bounds.y, 34, 1)
        fuzzyCompare(icon.bounds.width, 140, 1)
        fuzzyCompare(icon.bounds.height, 100, 1)
      } else {
        fuzzyCompare(icon.bounds.x, 98, 1)
        fuzzyCompare(icon.bounds.y, 25, 1)
        fuzzyCompare(icon.bounds.width, 14, 1)
        fuzzyCompare(icon.bounds.height, 160, 1)
      }
      var bounds = renderedBounds(icon)
      var ratio = data.size / 210
      fuzzyCompare(Math.max(bounds.width, bounds.height) * ratio, 84, 2)
      fuzzyCompare((bounds.x + bounds.width / 2) * ratio, data.size / 2, 1)
      fuzzyCompare((bounds.y + bounds.height / 2) * ratio, data.size / 2, 1)
      icon.destroy()
    }
  }

  function test_roundedArtwork_data() {
    return [
      { tag: "solid", file: "icon-solid.svg", height: 76 },
      { tag: "asymmetric-padding", file: "icon-padded.svg", height: 76 * 100 / 140 }
    ]
  }

  function test_roundedArtwork(data) {
    var source = Qt.resolvedUrl("fixtures/" + data.file)
    delete Geometry.measuredBounds[String(source)]
    for (var pass = 0; pass < 2; pass++) {
      var icon = createTemporaryObject(iconComponent, testCase, {
        width: 96, height: 96, source: source, artworkSize: 76, artworkRadius: 8
      })
      verify(icon !== null)
      tryVerify(function() { return icon.artworkReady && !!icon.bounds }, 3000)
      var bounds = renderedBounds(icon)
      fuzzyCompare(bounds.width * 96 / 210, 76, 2)
      fuzzyCompare(bounds.height * 96 / 210, data.height, 2)
      fuzzyCompare((bounds.x + bounds.width / 2) * 96 / 210, 48, 1)
      fuzzyCompare((bounds.y + bounds.height / 2) * 96 / 210, 48, 1)
      var topLeft = (bounds.y + 1) * capture.width + bounds.x + 1
      var topCenter = (bounds.y + 1) * capture.width + bounds.x + Math.floor(bounds.width / 2)
      if (icon.GraphicsInfo.api === GraphicsInfo.Software)
        verify(capture.pixels[topLeft * 4 + 3] > 128)
      else
        compare(capture.pixels[topLeft * 4 + 3], 0)
      verify(capture.pixels[topCenter * 4 + 3] > 128)
      icon.destroy()
    }
  }

  function test_roundingPreservesIconDetail() {
    var lines = ""
    for (var x = 0; x < 210; x += 12)
      lines += '<rect x="' + x + '" width="6" height="210" fill="black"/>'
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="210" height="210">'
      + '<rect width="210" height="210" fill="white"/>' + lines + '</svg>'
    var icon = createTemporaryObject(iconComponent, testCase, {
      width: 96, height: 96, source: "data:image/svg+xml," + encodeURIComponent(svg), artworkSize: 76
    })
    verify(icon !== null)
    tryVerify(function() { return icon.artworkReady && !!icon.bounds }, 3000)
    var nativeBounds = renderedBounds(icon)
    var nativePixels = capture.pixels
    icon.artworkRadius = 8
    tryVerify(function() { return icon.artworkReady }, 3000)
    var roundedBounds = renderedBounds(icon)
    fuzzyCompare(roundedBounds.width, nativeBounds.width, 2)
    fuzzyCompare(roundedBounds.height, nativeBounds.height, 2)

    var totalDelta = 0
    for (var sample = 32; sample < 178; sample++) {
      var offset = (105 * capture.width + sample) * 4
      totalDelta += Math.abs(nativePixels[offset] - capture.pixels[offset])
    }
    verify(totalDelta / 146 < 8, "Mean color error across the icon interior: " + totalDelta / 146)
  }

  function test_appIconKeepsFootprintIfMeasurementStalls() {
    var source = Qt.resolvedUrl("fixtures/icon-padded.svg")
    delete Geometry.measuredBounds[String(source)]
    var icon = createTemporaryObject(iconComponent, testCase, {
      width: 96, height: 96, source: source, artworkSize: 76, artworkRadius: 8, visible: false
    })
    verify(icon !== null)
    icon.measuring = true
    icon.visible = true
    tryVerify(function() { return icon.artworkReady }, 3000)
    var bounds = renderedBounds(icon)
    fuzzyCompare(Math.max(bounds.width, bounds.height) * 96 / 210, 76, 2)
  }
}
