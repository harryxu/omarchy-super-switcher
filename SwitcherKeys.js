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

function bindingOwners(bindings, modmask, key, submap, excludedSlot) {
  return bindings.filter(function(binding) {
    if (!bindingApplies(binding, modmask, submap)) return false
    if (excludedSlot && binding.omarchySlot === excludedSlot) return false
    var name = String(binding.key).toLowerCase()
    return name === key || (key === "grave" && name === "quoteleft")
  }).map(function(binding) {
    // Only callback IDs from this compositor can match a retained handle.
    var arg = String(binding.arg)
    return JSON.stringify(binding.dispatcher === "__lua" && /^[0-9]+$/.test(arg) ? arg : "foreign")
  }).join(", ")
}

function occupiedKeycodes(bindings, submap, mask, excludedSlot) {
  var codes = new Set()
  bindings.forEach(function(binding) {
    if (!bindingApplies(binding, mask, submap) || binding.mouse || binding.catch_all
        || (excludedSlot && binding.omarchySlot === excludedSlot)) return
    var code = Number.isSafeInteger(binding.keycode) && binding.keycode > 0 ? binding.keycode : physicalKeycode(binding.key)
    // An opaque physical bind must also take precedence if the report lost its code.
    if (code || !binding.key) codes.add(code)
  })
  return "{ " + Array.from(codes, function(code) { return "[" + code + "] = true" }).join(", ") + " }"
}

function keycodeOccupants(bindings, submap) {
  return [8, 9, 64, 65].map(function(mask) {
    return "[" + mask + "] = " + occupiedKeycodes(bindings, submap, mask)
  }).join(", ")
}

function occupiedKeysyms(bindings, mask, slot) {
  // A stock physical bind can have a different keysym in another layout.
  // Check named competitors against the actual pressed keys in that case.
  var candidates = bindings.filter(function(binding) {
    return bindingApplies(binding, mask, "") && binding.omarchySlot !== slot
      && !binding.mouse && !binding.catch_all && /^[A-Za-z0-9_]+$/.test(binding.key || "")
  }).map(function(binding) {
    var arg = String(binding.arg)
    var owner = binding.dispatcher === "__lua" && /^\d+$/.test(arg) ? arg : ""
    return "{ " + JSON.stringify(binding.key) + ", " + JSON.stringify(owner) + " }"
  })
  return "{ " + candidates.join(", ") + " }"
}

function processIdentity(stat) {
  var match = /^(\d+) \(.*\) (\S+(?: +\S+)*)$/.exec(String(stat).trim())
  var start = match && match[2].split(/ +/)[19]
  return start && /^\d+$/.test(start) ? { pid: match[1], started: start } : null
}

var bindingSnapshotCommand = "j/binds;/binds;repl return o and o.plugin_shortcuts and o.plugin_shortcuts.snapshot() or \"\""

function reconcileStockShortcuts(response, bindings, owner) {
  if (!owner || !/^[\da-f]+$/.test(owner.token)) return null
  var line = response.trim().split("\n").pop()
  var match = /^omarchy-plugin-shortcuts-v1 ([a-f0-9-]{36})((?: \d+:(?:[a-z-]+))*)$/.exec(line)
  if (!match) return null

  var stock = new Map(match[2].trim().split(" ").filter(Boolean).map(function(item) { return item.split(":") }))
  var slots = new Map()
  bindings.forEach(function(binding) {
    if (!binding || binding.submap !== "" || binding.dispatcher !== "__lua") return
    var slot = stock.get(String(binding.arg))
    if (!slot) return
    binding.ignore_mods = false
    if (slot === "-") return
    binding.omarchySlot = slot
    slots.set(slot, binding)
  })
  return { generation: match[1], owner: owner, slots: slots }
}

function releaseStockShortcuts(token) {
  if (!/^[\da-f]+$/.test(token)) return ""
  return "if o and o.plugin_shortcuts then o.plugin_shortcuts.release(" + JSON.stringify(token) + ") end "
}

function bindingCommand(appModifier, workspaceModifier, globalBindings, management) {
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
  var binds = shortcuts.map(function(shortcut) {
    var slot = shortcut[0].toLowerCase().replace(/ \+ /g, "-")
    var managed = management && management.slots.get(slot)
    var globalOwners = globalBindings ? bindingOwners(globalBindings, shortcut[4], shortcut[5], "", managed ? slot : "") : ""
    var submapOwners = globalBindings ? bindingOwners(globalBindings, shortcut[4], shortcut[5], submapName) : ""
    return `{
      key = "${shortcut[0]}", description = "${shortcut[1]}", modmask = ${shortcut[4]},
      managed_slot = ${managed ? JSON.stringify(slot) : "nil"},
      managed_keycodes = ${managed ? occupiedKeycodes(globalBindings, "", shortcut[4], slot) : "nil"},
      managed_keysyms = ${managed && (managed.keycode || physicalKeycode(managed.key))
        ? occupiedKeysyms(globalBindings, shortcut[4], slot) : "{}"},
      global_occupants = { ${globalOwners} }, submap_occupants = { ${submapOwners} },
      action = function() ${cycleCommand(shortcut[2], shortcut[3], true)} end
    }`
  }).join(", ")
  // The submap suppresses Super+click window drags while the panel is open.
  // Escape resets it before calling IPC, even if the shell has crashed.
  // Hyprland 0.56 removes every matching chord even through a handle's
  // remove method. Toggle the individual bindings through their handles.
  return trackShortcutCommand() + `
    local switcher_binds = _G.harryxu_super_switcher_bindings
      or { global = {}, submap = {}, submap_occupants = {} }
    _G.harryxu_super_switcher_bindings = switcher_binds
    if not switcher_binds.keycodes then
      -- An in-place upgrade can still have callbacks from the previous version.
      for _, installed in ipairs({ switcher_binds.global, switcher_binds.submap }) do
        for _, binding in pairs(installed) do binding:set_enabled(false) end
      end
      switcher_binds.keycodes = {}
    end
    local shortcuts = { ${binds} }
    local managed_actions = {}
    local function configure(scope, occupants)
      local installed = switcher_binds[scope]
      local owned = {}
      for _, binding in pairs(installed) do
        if binding.arg then owned[binding.arg] = true end
      end
      local function available(key)
        for _, arg in ipairs(occupants[key] or {}) do
          if not owned[arg] then return false end
        end
        return true
      end
      local active = {}
      for _, spec in ipairs(shortcuts) do
        if scope == "global" and spec.managed_slot then
          if available(spec.key) then
            managed_actions[spec.managed_slot] = function()
              local key = shortcut.last_key
              if not key or spec.managed_keycodes[0] or spec.managed_keycodes[key] then return false end
              for _, candidate in ipairs(spec.managed_keysyms) do
                if not owned[candidate[2]] and hl.is_key_down(candidate[1]) then return false end
              end
              spec.action()
              return true
            end
          end
        elseif available(spec.key) then
          local id = spec.key .. " / " .. spec.description .. " / keycode"
          local binding = installed[id]
          if not binding or binding:is_enabled() == nil then
            binding = hl.bind(spec.key, function()
              local keycodes = switcher_binds.keycodes[scope]
              local key = shortcut.last_key
              local occupied = keycodes and keycodes[spec.modmask]
              if not key or not keycodes or (occupied and (occupied[0] or occupied[key])) then
                return { ok = false }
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
        if not active[id] then binding:set_enabled(false) end
      end
    end
    ${globalBindings ? `
      switcher_binds.keycodes.global = { ${keycodeOccupants(globalBindings, "")} }
      switcher_binds.keycodes.submap = { ${keycodeOccupants(globalBindings, submapName)} }
      local global_occupants = {}
      for _, spec in ipairs(shortcuts) do
        global_occupants[spec.key] = spec.global_occupants
        switcher_binds.submap_occupants[spec.key] = spec.submap_occupants
      end
      configure("global", global_occupants)
      ${management ? `
        if o and o.plugin_shortcuts then
          o.plugin_shortcuts.claim("${management.generation}", {
            plugin = "harryxu.super-switcher", token = "${management.owner.token}",
            pid = "${management.owner.pid}", started = "${management.owner.started}",
          }, managed_actions)
        end
      ` : ""}
    ` : ""}
    hl.define_submap("${submapName}", function()
      configure("submap", switcher_binds.submap_occupants)
      if not switcher_binds.escape or switcher_binds.escape:is_enabled() == nil then
        switcher_binds.escape = hl.bind("Escape", function()
          hl.dispatch(hl.dsp.submap("reset"))
          hl.exec_cmd("omarchy-shell -q harryxu.super-switcher altTabCancel")
        end, { ignore_mods = true, description = "Cancel switcher" })
      end
    end)
  `
}

function submapCommand(active, appModifier, workspaceModifier, token) {
  if (active) {
    // Also covers IPC opens that race the startup/reload registration process.
    var watch = token && /^[\da-f]+$/.test(token)
      ? " if o and o.plugin_shortcuts and o.plugin_shortcuts.watch_submap then o.plugin_shortcuts.watch_submap("
          + JSON.stringify(token) + ") end" : ""
    return bindingCommand(appModifier, workspaceModifier) + " hl.dispatch(hl.dsp.submap(\"" + submapName + "\"))" + watch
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
  parseBindingSnapshot: parseBindingSnapshot,
  bindingSnapshotCommand: bindingSnapshotCommand, reconcileStockShortcuts: reconcileStockShortcuts,
  processIdentity: processIdentity, releaseStockShortcuts: releaseStockShortcuts,
  submapName: submapName, submapCommand: submapCommand,
  normalizeModifier: normalizeModifier, parseModifierConfig: parseModifierConfig,
  layerSetupCommand: layerSetupCommand, blurStateCommand: blurStateCommand
}
