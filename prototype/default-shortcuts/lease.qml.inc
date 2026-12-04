  // Local prototype host: renew the lease only for a loaded, enabled panel.
  Process {
    id: defaultShortcutLease
  }

  Timer {
    interval: 350
    repeat: true
    running: true
    onTriggered: {
      if (defaultShortcutLease.running) return
      var id = "harryxu.super-switcher"
      var loader = shell.panelLoaders[id]
      var switcher = loader && loader.item
      var ready = switcher && shell.pluginRegistry.isEnabled(id) &&
        switcher.appModifier === "super" && switcher.workspaceModifier === "alt"
      defaultShortcutLease.command = ["hyprctl", "eval",
        "local host = _G.omarchy_default_shortcut_prototype if host then host.refresh(" +
        (ready ? "true" : "false") + ") end"]
      defaultShortcutLease.running = true
    }
  }
