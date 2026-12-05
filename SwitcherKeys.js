.pragma library

var submapName = "harryxu-super-switcher"
var backdropNamespace = "harryxu-super-switcher-system-backdrop"
// A quick release commits the selection. Holding through this delay opens the panel.
var holdThresholdMs = 60

// Capture physical Alt/Win positions before the IPC handoff. Hyprland's keysym
// query can use the global keymap and miss a per-device altwin:swap_alt_win mapping.
function cycleCommand(step, mode, fromBinding) {
  var localScope = '(hl.is_key_down("a") or hl.is_key_down("A"))'
  var capture = "local held = {} "
    + "for _, code in ipairs({64, 108, 133, 134}) do "
    + "if hl.is_key_down(code) then table.insert(held, code) end end "
    + "local keycodes = #held > 0 and table.concat(held, \",\") or \"none\" "
  var direction = step < 0 ? "-1" : "1"
  if (fromBinding) {
    var shortcutMode = mode === "apps" ? localScope + ' and "localApps" or "apps"' : '"' + mode + '"'
    return capture
      + "shortcut.id = shortcut.id + 1 shortcut.key = shortcut.last_key shortcut.modifiers = held "
      + "local mode = " + shortcutMode + " "
      + 'hl.dispatch(hl.dsp.event("harryxu.super-switcher press ' + direction
      + ' " .. keycodes .. " " .. mode .. " " .. shortcut.id))'
  }
  var method = mode === "workspaces" ? '"workspaceCycleHeld"'
    : mode === "windows" ? '"windowCycleHeld"'
    : localScope + ' and "localCycleHeld" or "cycleHeld"'
  return capture
    + "local method = " + method + " "
    + 'hl.exec_cmd("omarchy-shell -q harryxu.super-switcher " .. method .. " ' + direction + ' " .. keycodes)'
}

function trackShortcutCommand() {
  // The keyboard event precedes the binding callback. Capture the actual XKB
  // code so repeat survives a layout or modifier mapping different from the default.
  return "local shortcut = _G.harryxu_super_switcher_shortcut "
    + "if not shortcut then shortcut = { id = 0 } _G.harryxu_super_switcher_shortcut = shortcut "
    + "shortcut.is_held = function(released) "
    + "if not shortcut.key or shortcut.key == released or not hl.is_key_down(shortcut.key) then return false end "
    + "for _, code in ipairs(shortcut.modifiers) do "
    + "if code ~= released and hl.is_key_down(code) then return true end end return false end "
    + 'shortcut.listener = hl.on("input.keyboard.key", function(code, _, event) '
    + "if event == 1 then shortcut.last_key = code "
    + "elseif event == 0 and shortcut.key and not shortcut.is_held(code) then shortcut.key = nil end "
    + "end) end "
}

function shortcutHeldCommand(press) {
  return "local shortcut = _G.harryxu_super_switcher_shortcut "
    + "return shortcut ~= nil and shortcut.id == " + press
    + ' and hl.get_current_submap() == "' + submapName + '" and shortcut.is_held()'
}

function normalizeModifier(value, fallback) {
  var name = String(value || "").trim().toLowerCase()
  if (name === "super") return "super"
  if (name === "alt" || name === "opt" || name === "option") return "alt"
  return fallback || ""
}

function parseModifierConfig(text) {
  var parts = String(text || "").trim().split(/\s+/)
  if (parts.length === 2) {
    var apps = normalizeModifier(parts[0], "")
    var workspaces = normalizeModifier(parts[1], "")
    if (apps && workspaces && apps !== workspaces)
      return { apps: apps, workspaces: workspaces }
  }
  return { apps: "super", workspaces: "alt" }
}

function physicalKeycode(key) {
  var match = /(?:^|\+)\s*code:(\d+)\s*$/i.exec(String(key || ""))
  var code = match ? Number(match[1]) : 0
  return Number.isSafeInteger(code) && code > 0 ? code : 0
}

function parseBindingSnapshot(response) {
  var separator = response.indexOf("\n\n\n")
  var bindings
  try { bindings = JSON.parse(separator < 0 ? response : response.slice(0, separator)) } catch (error) { return null }
  if (!Array.isArray(bindings)) return null
  if (separator < 0) return bindings

  // Hyprland 0.56's text listing recovers keycodes omitted from JSON.
  // Hyprland 0.57 also reports flags in the text listing.
  var text = response.slice(separator + 3)
  var rows = /^bind[a-z]*\n(?:\tflags: ((?:[a-z_]+(?:, [a-z_]+)*)?)\n)?\tmodmask: (\d+)\n\tsubmap: ([^\n]*)\n\tkey: ([^\n]*)\n\tkeycode: (\d+)\n\tcatchall: (true|false)\n\tdescription: /gm
  var entries = []
  var row
  while ((row = rows.exec(text)) !== null) entries.push(row)
  if (entries.length !== bindings.length || !bindings.every(function(binding, index) {
    var entry = entries[index]
    return binding && binding.modmask === Number(entry[2]) && binding.submap === entry[3]
      && (!binding.key || binding.key === entry[4]) && binding.keycode === Number(entry[5])
      && String(binding.catch_all) === entry[6]
  })) return bindings

  return bindings.map(function(binding, index) {
    var entry = entries[index]
    if (!binding.key && !binding.keycode) binding.keycode = physicalKeycode(entry[4])
    if (typeof binding.ignore_mods !== "boolean" && entry[1] !== undefined)
      binding.ignore_mods = entry[1].split(", ").indexOf("ignore_mods") !== -1
    return binding
  })
}

function bindingApplies(binding, modmask, submap) {
  // Older reports cannot tell us whether the existing bind matches every mask.
  return binding && (binding.modmask === modmask || binding.ignore_mods !== false)
    && (binding.submap === submap || binding.submap_universal === true || binding.submap_universal === "true")
}

function bindingOwners(bindings, modmask, key, submap) {
  return bindings.filter(function(binding) {
    if (!bindingApplies(binding, modmask, submap)) return false
    var name = String(binding.key).toLowerCase()
    return name === key || (key === "grave" && name === "quoteleft")
  }).map(bindingOwner).join(", ")
}

function bindingOwner(binding) {
  // Only callback IDs from this compositor can match a retained handle.
  var arg = String(binding.arg)
  return JSON.stringify(binding.dispatcher === "__lua" && /^[0-9]+$/.test(arg) ? arg : "foreign")
}

function physicalBindingCode(binding) {
  if (binding.mouse || binding.catch_all) return null
  var code = Number.isSafeInteger(binding.keycode) && binding.keycode > 0 ? binding.keycode : physicalKeycode(binding.key)
  // An empty report can hide a physical bind without identifying its key.
  return !code && binding.key ? null : code
}

function keycodeOccupants(bindings, submap) {
  return [8, 9, 64, 65].map(function(mask) {
    var codes = new Map()
    bindings.forEach(function(binding) {
      if (!bindingApplies(binding, mask, submap)) return
      var code = physicalBindingCode(binding)
      if (code === null) return
      if (!codes.has(code)) codes.set(code, new Set())
      codes.get(code).add(bindingOwner(binding))
    })
    return "[" + mask + "] = { " + Array.from(codes, function(entry) {
      return "[" + entry[0] + "] = { " + Array.from(entry[1]).join(", ") + " }"
    }).join(", ") + " }"
  }).join(", ")
}

// Omarchy stock actions on the two keys used by the switcher. Include the
// other Tab chords so a 0.56 report without ignore_mods can distinguish the
// exact-modifier defaults from an ambiguous custom binding.
var stockTabActions = {
  8: ["Focus on next window", "Reveal active window on top"],
  9: ["Focus on previous window", "Reveal active window on top"],
  12: ["Focus on next monitor"],
  13: ["Focus on previous monitor"],
  64: ["Next workspace"],
  65: ["Previous workspace"],
  68: ["Former workspace"],
  72: ["Next window in group"],
  73: ["Previous window in group"]
}
var stockGraveActions = {
  64: ["Toggle Quake console"],
  65: ["Move window to Quake console"]
}

function bindingKey(binding) {
  var code = binding.keycode || physicalKeycode(binding.key)
  return code ? "code:" + code : String(binding.key).toLowerCase()
}

function symbolOccupants(bindings, mask, submap) {
  // A physical key can produce another symbol on a different layout.
  return bindings.filter(function(binding) {
    return bindingApplies(binding, mask, submap) && !binding.mouse && !binding.catch_all
      && /^[A-Za-z0-9_]+$/.test(bindingKey(binding))
  }).map(function(binding) {
    return "{ " + JSON.stringify(binding.key) + ", " + bindingOwner(binding) + " }"
  }).join(", ")
}

function stockActions(key, mask) {
  if (key === "tab") return stockTabActions[mask] || []
  if (key === "grave" || key === "code:49") return stockGraveActions[mask] || []
  return []
}

function knownStockBinding(binding) {
  return binding.submap === "" && binding.dispatcher === "__lua"
    && /^[0-9]+$/.test(String(binding.arg)) && binding.ignore_mods !== true
    && (binding.submap_universal === false || binding.submap_universal === "false")
    && !binding.release && !binding.repeat && !binding.longPress && !binding.locked
    && !binding.mouse && !binding.catch_all && !binding.non_consuming && !binding.auto_consuming
    && stockActions(bindingKey(binding), binding.modmask).indexOf(binding.description) >= 0
}

function stockTakeover(bindings, mask, key, chord) {
  var keycode = key === "tab" ? 23 : 49
  var matches = bindings.filter(function(binding) {
    if (!binding) return false
    var name = bindingKey(binding)
    return binding.modmask === mask
      && (name === key || name === "code:" + keycode || (key === "grave" && name === "quoteleft"))
  })
  if (!matches.length || matches.some(function(binding) { return !knownStockBinding(binding) })) return null

  // hl.unbind removes by declared chord across submaps. Only use it when the
  // complete matching group is a stock group in the global submap.
  var name = bindingKey(matches[0])
  var expected = stockActions(name, mask)
  var descriptions = matches.map(function(binding) { return binding.description })
  if (descriptions.length !== expected.length || expected.some(function(description) {
    return descriptions.indexOf(description) < 0
  }) || matches.some(function(binding) { return bindingKey(binding) !== name })) return null

  var replacement = name === "code:49" ? chord.replace(/grave$/, name) : chord
  var remaining = bindings.filter(function(binding) { return matches.indexOf(binding) < 0 })
  if (bindingOwners(remaining, mask, key, "") || remaining.some(function(binding) {
    if (!bindingApplies(binding, mask, "")) return false
    var code = physicalBindingCode(binding)
    // Keep the original shortcut if the replacement would yield on keypress.
    return code === 0 || code === keycode
  })) return null
  return { chord: replacement, removed: matches, remaining: remaining }
}

function bindingSnapshotCommand(id) {
  return "j/binds;/binds;eval _G.harryxu_super_switcher_scan = " + JSON.stringify(id)
}

function bindingCommand(appModifier, workspaceModifier, globalBindings, owner, scan) {
  var appKey = normalizeModifier(appModifier, "super")
  var workspaceKey = normalizeModifier(workspaceModifier, "alt")
  if (appKey === workspaceKey) {
    appKey = "super"
    workspaceKey = "alt"
  }
  var appMod = appKey.toUpperCase()
  var wsMod = workspaceKey.toUpperCase()
  var appMask = appKey === "super" ? 64 : 8
  var wsMask = workspaceKey === "super" ? 64 : 8
  var shortcuts = [
    [appMod + " + TAB", "App switcher next", 1, "apps", appMask, "tab"],
    [appMod + " + SHIFT + TAB", "App switcher prev", -1, "apps", appMask | 1, "tab"],
    [appMod + " + grave", "Window switcher next", 1, "windows", appMask, "grave"],
    [appMod + " + SHIFT + grave", "Window switcher prev", -1, "windows", appMask | 1, "grave"],
    [wsMod + " + TAB", "Workspace switcher next", 1, "workspaces", wsMask, "tab"],
    [wsMod + " + SHIFT + TAB", "Workspace switcher prev", -1, "workspaces", wsMask | 1, "tab"]
  ]
  // Compare snapshots without changing the existing conservative behavior
  // for user bindings on older compositor versions.
  var bindings = globalBindings && globalBindings.map(function(binding) {
    return scan && binding && knownStockBinding(binding)
      ? Object.assign({}, binding, { ignore_mods: false }) : binding
  })
  var removed = new Set()
  var binds = shortcuts.map(function(shortcut) {
    var takeover = scan && bindings ? stockTakeover(bindings, shortcut[4], shortcut[5], shortcut[0]) : null
    if (takeover) takeover.removed.forEach(function(binding) { removed.add(binding) })
    var remaining = takeover ? takeover.remaining : bindings
    var globalOwners = bindings ? bindingOwners(remaining, shortcut[4], shortcut[5], "") : ""
    var submapOwners = bindings ? bindingOwners(bindings, shortcut[4], shortcut[5], submapName) : ""
    var checkSymbols = bindings && shortcut[3] === "windows"
    return `{
      key = "${shortcut[0]}", description = "${shortcut[1]}", modmask = ${shortcut[4]},
      takeover = ${takeover ? JSON.stringify(takeover.chord) : "nil"},
      global_occupants = { ${globalOwners} }, submap_occupants = { ${submapOwners} },
      global_symbols = { ${checkSymbols ? symbolOccupants(remaining, shortcut[4], "") : ""} },
      submap_symbols = { ${checkSymbols ? symbolOccupants(bindings, shortcut[4], submapName) : ""} },
      action = function() ${cycleCommand(shortcut[2], shortcut[3], true)} end
    }`
  }).join(", ")
  // The submap suppresses Super+click window drags while the panel is open.
  // Escape resets it before calling IPC, even if the shell has crashed.
  // Hyprland 0.56 removes every matching chord even through a handle's
  // remove method. Toggle the individual bindings through their handles.
  var currentScan = scan ? "if _G.harryxu_super_switcher_scan ~= " + JSON.stringify(scan) + " then return end " : ""
  return currentScan + trackShortcutCommand() + `
    local switcher_binds = _G.harryxu_super_switcher_bindings
      or { global = {}, submap = {}, submap_occupants = {} }
    _G.harryxu_super_switcher_bindings = switcher_binds
    switcher_binds.overrides = switcher_binds.overrides or {}
    switcher_binds.owners = switcher_binds.owners or {}
    switcher_binds.symbols = switcher_binds.symbols or { global = {}, submap = {} }
    ${owner ? "switcher_binds.owner = " + JSON.stringify(owner) : ""}
    if not switcher_binds.keycodes then
      -- An in-place upgrade can still have callbacks from the previous version.
      for _, installed in ipairs({ switcher_binds.global, switcher_binds.submap }) do
        for _, binding in pairs(installed) do binding:set_enabled(false) end
      end
      switcher_binds.keycodes = {}
    end
    local shortcuts = { ${binds} }
    local function live(binding)
      return binding and tostring(binding) ~= "HL.Keybind(expired)"
    end
    local function configure(scope, occupants)
      local installed = switcher_binds[scope]
      local owned = {}
      switcher_binds.owners[scope] = owned
      for _, binding in pairs(installed) do
        if live(binding) and binding.arg then owned[binding.arg] = true end
      end
      local function available(entries)
        for _, arg in ipairs(entries or {}) do
          if not switcher_binds.owners[scope][arg] then return false end
        end
        return true
      end
      local active = {}
      for _, spec in ipairs(shortcuts) do
        if available(occupants[spec.key]) then
          if scope == "global" and spec.takeover then
            hl.unbind(spec.takeover)
            switcher_binds.overrides[spec.key] = spec.takeover
          end
          local chord = switcher_binds.overrides[spec.key] or spec.key
          local id = chord .. " / " .. spec.description .. " / keycode"
          local binding = installed[id]
          if not live(binding) or binding:is_enabled() == nil then
            binding = hl.bind(chord, function()
              local keycodes = switcher_binds.keycodes[scope]
              local key = shortcut.last_key
              local occupied = keycodes and keycodes[spec.modmask]
              if not key or not keycodes or (occupied and (not available(occupied[0]) or not available(occupied[key]))) then
                return { ok = false }
              end
              if chord:find("code:", 1, true) then
                for _, candidate in ipairs(switcher_binds.symbols[scope][spec.key] or {}) do
                  if not switcher_binds.owners[scope][candidate[2]] and hl.is_key_down(candidate[1]) then
                    return { ok = false }
                  end
                end
              end
              spec.action()
              return { ok = true }
            end, { auto_consuming = true, description = spec.description })
            installed[id] = binding
          else
            binding:set_enabled(true)
          end
          active[id] = true
        end
      end
      for id, binding in pairs(installed) do
        if not active[id] and live(binding) then binding:set_enabled(false) end
      end
    end
    ${globalBindings ? `
      if next(switcher_binds.overrides) and switcher_binds.modifiers ~= "${appKey} ${workspaceKey}" then
        if not switcher_binds.reloading then
          switcher_binds.reloading = true
          hl.exec_cmd("hyprctl reload")
        end
        return
      end
      switcher_binds.modifiers = "${appKey} ${workspaceKey}"
      switcher_binds.keycodes.global = { ${keycodeOccupants(bindings.filter(function(binding) { return !removed.has(binding) }), "")} }
      switcher_binds.keycodes.submap = { ${keycodeOccupants(bindings, submapName)} }
      local global_occupants = {}
      for _, spec in ipairs(shortcuts) do
        global_occupants[spec.key] = spec.global_occupants
        switcher_binds.submap_occupants[spec.key] = spec.submap_occupants
        switcher_binds.symbols.global[spec.key] = spec.global_symbols
        switcher_binds.symbols.submap[spec.key] = spec.submap_symbols
      end
      configure("global", global_occupants)
    ` : ""}
    hl.define_submap("${submapName}", function()
      configure("submap", switcher_binds.submap_occupants)
      if not live(switcher_binds.escape) or switcher_binds.escape:is_enabled() == nil then
        switcher_binds.escape = hl.bind("Escape", function()
          hl.dispatch(hl.dsp.submap("reset"))
          hl.exec_cmd("omarchy-shell -q harryxu.super-switcher altTabCancel")
        end, { ignore_mods = true, description = "Cancel switcher" })
      end
    end)
  `
}

function cleanupBindingsCommand(owner) {
  return `local state = _G.harryxu_super_switcher_bindings
    if not state or state.owner ~= ${JSON.stringify(owner)} then return end
    ${submapCommand(false)}
    for _, installed in ipairs({ state.global, state.submap }) do
      for _, binding in pairs(installed) do
        if tostring(binding) ~= "HL.Keybind(expired)" then binding:set_enabled(false) end
      end
    end
    if state.overrides and next(state.overrides) then hl.exec_cmd("hyprctl reload") end`
}

function submapCommand(active, appModifier, workspaceModifier) {
  if (active) {
    // Also covers IPC opens that race the startup/reload registration process.
    return bindingCommand(appModifier, workspaceModifier) + " hl.dispatch(hl.dsp.submap(\"" + submapName + "\"))"
  }
  // Never reset another application's submap during cleanup or shell startup.
  return "if hl.get_current_submap() == \"" + submapName + "\" then "
    + "hl.dispatch(hl.dsp.submap(\"reset\")) end"
}

function parseHeldKeys(value) {
  if (value === "none") return []
  var parts = String(value).split(",")
  var codes = []
  for (var i = 0; i < parts.length; i++) {
    if (!/^(64|108|133|134)$/.test(parts[i])) return null
    var code = Number(parts[i])
    if (codes.indexOf(code) < 0) codes.push(code)
  }
  return codes
}

function pendingCommand(codes, generation) {
  var keys = codes.map(function(code) { return "[" + code + "] = true" }).join(", ")
  // Hyprland emits the release event before clearing that key's pressed state.
  // Ignore the released code when checking the other captured modifiers.
  return "local state = _G.harryxu_super_switcher_pending or {} "
    + "_G.harryxu_super_switcher_pending = state "
    + "local keys = {" + keys + "} "
    + "local function any_held(released) "
    + "for code in pairs(keys) do if code ~= released and hl.is_key_down(code) then return true end end "
    + "return false end "
    + "local function stop_timer() "
    + "if state.timer then state.timer:set_enabled(false) end "
    + "state.deadline = nil end "
    + "local function stop() "
    + "if state.release then state.release:remove() state.release = nil end stop_timer() end "
    // Keep tracking release after the hold threshold until the panel has
    // keyboard focus and checks the modifiers itself.
    + "local function finish(held) if held then stop_timer() else stop() end "
    + "local action = held and \"hold\" or \"release\" "
    + "hl.dispatch(hl.dsp.event(\"harryxu.super-switcher \" .. action .. \" " + generation + "\")) end "
    + "if not any_held() then finish(false) return end "
    + "stop() "
    + "state.generation = " + generation + " "
    + "state.release = hl.on(\"input.keyboard.key\", function(code, _, event) "
    + "if event == 0 and keys[code] and not any_held(code) then finish(false) end end) "
    + "state.deadline = function() finish(any_held()) end "
    // Hyprland reclaims a oneshot timer only after it fires. Keep one reusable
    // timer and stop it on release or on its first callback.
    + "if state.timer then state.timer:set_timeout(" + holdThresholdMs + ") "
    + "else state.timer = hl.timer(function() state.deadline() end, "
    + "{ timeout = " + holdThresholdMs + ", type = \"repeat\" }) end"
}

function releaseCommand(codes, generation, trackAppScope, revision) {
  var checks = codes.map(function(code) { return "hl.is_key_down(" + code + ")" })
  // Transfer release tracking to the focused panel in the same compositor call.
  return "local state = _G.harryxu_super_switcher_pending "
    + "if state and state.generation == " + generation + " and state.release then "
    + "state.release:remove() state.release = nil end "
    + "if not (" + (checks.length ? checks.join(" or ") : "false") + ") then "
    + "hl.dispatch(hl.dsp.event(\"harryxu.super-switcher release " + generation + "\")) "
    + (trackAppScope ? "else hl.exec_cmd(\"omarchy-shell -q harryxu.super-switcher.switcher acceptAppScope "
      + generation + " " + revision + " \" .. tostring(hl.is_key_down(\"a\") or hl.is_key_down(\"A\"))) " : "")
    + "end"
}

function blurStateCommand(followAnimations) {
  return 'return hl.get_config("decoration.blur.enabled") == true'
    + (followAnimations ? ' and hl.get_config("animations.enabled") == true' : '')
}

function layerSetupCommand() {
  return `
    if not _G.harryxu_super_switcher_layer_rules then
      hl.layer_rule({ match = { namespace = "^harryxu-super-switcher$" },
        no_anim = true, animation = "none" })
      -- Hyprland draws higher orders first, below the interactive panel.
      hl.layer_rule({ match = { namespace = "^${backdropNamespace}$" },
        order = 1, no_anim = true, animation = "none" })
      _G.harryxu_super_switcher_layer_rules = true
    end
  `
}

if (typeof module !== "undefined") module.exports = {
  cycleCommand: cycleCommand, bindingCommand: bindingCommand, shortcutHeldCommand: shortcutHeldCommand,
  parseHeldKeys: parseHeldKeys, pendingCommand: pendingCommand, releaseCommand: releaseCommand,
  bindingSnapshotCommand: bindingSnapshotCommand, cleanupBindingsCommand: cleanupBindingsCommand,
  parseBindingSnapshot: parseBindingSnapshot,
  submapName: submapName, submapCommand: submapCommand,
  normalizeModifier: normalizeModifier, parseModifierConfig: parseModifierConfig,
  layerSetupCommand: layerSetupCommand, blurStateCommand: blurStateCommand
}
