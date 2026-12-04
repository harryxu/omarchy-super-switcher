.pragma library

var ICON_ALIASES = {
    "org.kde.dolphin": "system-file-manager",
    "dolphin": "system-file-manager",
    "code": "vscode",
    "com.visualstudio.code": "vscode",
    "google-chrome": "google-chrome",
    "com.google.chrome": "google-chrome",
    "whatsapp": "WhatsApp",
    "discord": "Discord",
    "omarchy-discord": "Discord",
    "tui.tile": "kitty"
}

function normalizeId(value) {
    return String(value || "").trim().replace(/\.desktop$/i, "")
}

function entryForId(rawId, entries) {
    var lower = normalizeId(rawId).toLowerCase()
    if (!lower) return null
    for (var i = 0; i < entries.length; i++) {
        if (normalizeId(entries[i].id).toLowerCase() === lower) return entries[i]
    }
    for (var j = 0; j < entries.length; j++) {
        if (String(entries[j].startupClass || "").toLowerCase() === lower) return entries[j]
    }
    return null
}

function entryFor(rawId, entries) {
    var entry = entryForId(rawId, entries)
    if (entry) return entry
    var lower = normalizeId(rawId).toLowerCase()
    // Generated browser web-app classes can contain their desktop-entry name.
    // Gate fuzzy names so a short web-app name cannot capture normal apps.
    if (/^(chrome|chromium|google-chrome)[-_.]/.test(lower) || /__-default(-\d+)?$/.test(lower)) {
        for (var i = 0; i < entries.length; i++) {
            var name = String(entries[i].name || "").toLowerCase()
            if (name && lower.indexOf(name) !== -1) return entries[i]
        }
    }
    return null
}

function entryForTitle(rawTitle, entries) {
    var title = String(rawTitle || "").trim()
    if (!title) return null
    var exact = entryFor(title, entries)
    if (exact) return exact
    var lower = title.toLowerCase()
    for (var i = 0; i < entries.length; i++) {
        if (String(entries[i].name || "").trim().toLowerCase() === lower) return entries[i]
    }
    for (var j = 0; j < entries.length; j++) {
        if (String(entries[j].genericName || "").trim().toLowerCase() === lower) return entries[j]
    }
    if (/^[a-z0-9]{3,}$/.test(lower)) {
        for (var k = 0; k < entries.length; k++) {
            var id = normalizeId(entries[k].id).toLowerCase()
            if (id.endsWith("-" + lower) || id.endsWith("." + lower)) return entries[k]
        }
    }
    return null
}

function appFromEntry(entry) {
    return { id: normalizeId(entry.id), name: entry.name || entry.id, icon: entry.icon || "" }
}

function windowAppIds(window) {
    var ipc = window.lastIpcObject || {}
    return [window.wayland ? window.wayland.appId : "", ipc["class"], ipc.initialClass, ipc.appId]
}

function appForWindow(window, entries) {
    if (!window) return null
    var ids = windowAppIds(window)
    var fallback = ""
    for (var i = 0; i < ids.length; i++) {
        var id = normalizeId(ids[i])
        if (!id) continue
        if (!fallback) fallback = id
        var entry = entryFor(id, entries)
        if (entry) return appFromEntry(entry)
    }
    if (fallback) return { id: fallback, name: fallback.replace(/[-_]+/g, " "), icon: "" }
    var ipc = window.lastIpcObject || {}
    var titles = [ipc.initialTitle, window.wayland ? window.wayland.title : "", ipc.title, window.title]
    var fallbackTitle = ""
    for (var j = 0; j < titles.length; j++) {
        var title = String(titles[j] || "").trim()
        if (!title) continue
        if (!fallbackTitle) fallbackTitle = title
        var titleEntry = entryForTitle(title, entries)
        if (titleEntry) return appFromEntry(titleEntry)
    }
    return fallbackTitle ? { id: fallbackTitle, name: fallbackTitle, icon: "" } : null
}

function touchWindow(history, address) {
    if (!address) return history.slice()
    return [address].concat(history.filter(function(value) { return value !== address }))
}

function isSwitchableWindow(window) {
    if (!window || !window.address) return false
    var ipc = window.lastIpcObject || {}
    // Quickshell can create a toplevel from a title event before a window maps.
    return ipc.mapped !== false && (ipc.mapped === true || !!window.workspace || !!window.wayland)
}

function quitAppId(window, entries) {
    if (!isSwitchableWindow(window)) return ""
    // Join windows only by their reported app ID or class and exact desktop entry aliases.
    var ids = windowAppIds(window)
    for (var i = 0; i < ids.length; i++) {
        var id = normalizeId(ids[i])
        if (!id) continue
        var entry = entryForId(ids[i], entries)
        return (normalizeId(entry && entry.id) || id).toLowerCase()
    }
    return ""
}

function windowInWorkspace(window, workspaceId) {
    if (!window) return false
    var workspace = window.workspace || (window.lastIpcObject || {}).workspace
    return !!workspace && Number(workspace.id) === Number(workspaceId)
}

function buildApps(windows, entries, history, workspaceId) {
    var ordered = []
    for (var i = 0; i < windows.length; i++) {
        var window = windows[i]
        if (!isSwitchableWindow(window)) continue
        if (workspaceId !== undefined && workspaceId !== null && !windowInWorkspace(window, workspaceId)) continue
        var app = appForWindow(window, entries)
        if (!app) continue
        var index = history.indexOf(window.address)
        var rank = (window.lastIpcObject || {}).focusHistoryID
        ordered.push({
            app: app,
            window: window,
            historyRank: index < 0 ? history.length : index,
            compositorRank: Number.isSafeInteger(rank) && rank >= 0 ? rank : Infinity,
        })
    }
    // The compositor snapshot fills gaps before we have observed live focus.
    ordered.sort(function(a, b) {
        if (a.historyRank !== b.historyRank) return a.historyRank - b.historyRank
        return a.compositorRank === b.compositorRank ? 0 : a.compositorRank - b.compositorRank
    })
    var apps = []
    for (var j = 0; j < ordered.length; j++) {
        var item = ordered[j]
        var existing = -1
        for (var k = 0; k < apps.length; k++) {
            if (apps[k].id.toLowerCase() === item.app.id.toLowerCase()) { existing = k; break }
        }
        if (existing >= 0) apps[existing].addresses.push(item.window.address)
        else apps.push({
            id: item.app.id,
            name: item.app.name,
            icon: item.app.icon,
            addresses: [item.window.address],
            quitId: quitAppId(item.window, entries),
        })
    }
    return apps
}

function buildWindows(windows, entries, appId) {
    var id = normalizeId(appId).toLowerCase()
    var matches = []
    if (!id) return matches
    // Keep compositor model order so separate quick taps can cycle past two windows.
    for (var i = 0; i < windows.length; i++) {
        var window = windows[i]
        if (!isSwitchableWindow(window)) continue
        var app = appForWindow(window, entries)
        if (app && app.id.toLowerCase() === id)
            matches.push({ id: window.address, name: app.name, window: window })
    }
    return matches
}

function quitPlan(windows, entries, quitId, originalAddresses) {
    var matches = []
    if (!quitId) return { windows: [], dialog: null }
    for (var i = 0; i < windows.length; i++) {
        var window = windows[i]
        if (quitAppId(window, entries) === quitId) matches.push(window)
    }
    // A modal may have a different app ID (for example, a file chooser).
    // Its exported parent still identifies the app that needs a response.
    for (var j = 0; j < windows.length; j++) {
        var candidate = windows[j]
        if (!isSwitchableWindow(candidate) || !candidate.wayland) continue
        var parent = candidate.wayland.parent
        if (!parent) continue
        if (matches.indexOf(candidate) !== -1) return { windows: [], dialog: candidate }
        for (var k = 0; k < matches.length; k++) {
            if (matches[k].wayland === parent) return { windows: [], dialog: candidate }
        }
    }
    // Some clients do not export a modal's parent. A new window from the app
    // immediately after a quit request also needs its keyboard input back.
    if (originalAddresses) {
        for (var n = 0; n < matches.length; n++) {
            if (originalAddresses.indexOf(matches[n].address) === -1)
                return { windows: [], dialog: matches[n] }
        }
    }
    return { windows: matches, dialog: null }
}

function selectionIndex(apps, selectedId, previousIndex) {
    if (!apps.length) return -1
    for (var i = 0; i < apps.length; i++) if (apps[i].id === selectedId) return i
    return Math.max(0, Math.min(previousIndex, apps.length - 1))
}

function initialIndex(apps, currentId, step) {
    if (!apps.length) return -1
    for (var i = 0; i < apps.length; i++) {
        if (apps[i].id === currentId) return (i + step + apps.length) % apps.length
    }
    return step > 0 ? 0 : apps.length - 1
}

function iconName(app) {
    var icon = String(app.icon || "").trim()
    if (icon && icon !== "application-x-executable") return icon
    var id = normalizeId(app.id).toLowerCase()
    return ICON_ALIASES[id] || "application-x-executable"
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        appForWindow: appForWindow,
        buildApps: buildApps,
        buildWindows: buildWindows,
        entryFor: entryFor,
        entryForTitle: entryForTitle,
        iconName: iconName,
        initialIndex: initialIndex,
        isSwitchableWindow: isSwitchableWindow,
        normalizeId: normalizeId,
        quitAppId: quitAppId,
        quitPlan: quitPlan,
        selectionIndex: selectionIndex,
        touchWindow: touchWindow,
        windowInWorkspace: windowInWorkspace
    }
}
