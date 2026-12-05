.pragma library

var submapName = "harryxu-super-switcher"
var backdropNamespace = "harryxu-super-switcher-system-backdrop"
// A quick release commits the selection. Holding through this delay opens the panel.
var holdThresholdMs = 60

// Capture physical Alt/Win positions before the IPC handoff. Hyprland's keysym
// query can use the global keymap and miss a per-device altwin:swap_alt_win mapping.
function cycleCommand(step, mode, fromBinding, requireCtrl) {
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
      + "shortcut.require_ctrl = " + (requireCtrl ? "true" : "false") + " "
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
    + "if not shortcut then shortcut = { id = 0 } _G.harryxu_super_switcher_shortcut = shortcut end "
    + "shortcut.is_held = function(released) "
    + "if not shortcut.key or shortcut.key == released or not hl.is_key_down(shortcut.key) then return false end "
    + 'if shortcut.require_ctrl and not ((released ~= 37 and hl.is_key_down("Control_L")) '
    + 'or (released ~= 105 and hl.is_key_down("Control_R"))) then return false end '
    + "for _, code in ipairs(shortcut.modifiers) do "
    + "if code ~= released and hl.is_key_down(code) then return true end end return false end "
    + 'if not shortcut.listener then shortcut.listener = hl.on("input.keyboard.key", function(code, _, event) '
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
    var workspaces = normalizeWorkspaceModifier(parts[1])
    if (apps && workspaces)
      return { apps: apps, workspaces: workspaces }
  }
  return { apps: "alt", workspaces: "alt" }
}

function normalizeWorkspaceModifier(value) {
  // Accept existing saved values and the form returned by shortcutModifiers.
  return normalizeModifier(String(value || "").trim().toLowerCase().replace(/^ctrl\+/, ""), "")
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

function bindingOwner(binding) {
  // Hyprland 0.57 reports Lua dispatchers as function addresses. Match the
  // callback ID in arg against retained handles for either report format.
  var arg = String(binding.arg)
  var luaDispatcher = binding.dispatcher === "__lua" || /^function: 0x[0-9a-f]+$/i.test(binding.dispatcher)
  return JSON.stringify(luaDispatcher && /^[0-9]+$/.test(arg) ? arg : "foreign")
}

function physicalBindingCode(binding) {
  var code = Number.isSafeInteger(binding.keycode) && binding.keycode > 0 ? binding.keycode : physicalKeycode(binding.key)
  // Zero also represents a physical bind whose report lost its keycode.
  return !code && binding.key ? null : code
}

function shortcut(chord, description, step, mode, mask, code, symbols) {
  return { chord: chord, description: description, step: step, mode: mode, mask: mask, code: code, symbols: symbols }
}

function shortcutSpecs(appModifier, workspaceModifier) {
  var app = normalizeModifier(appModifier, "alt")
  var workspace = normalizeModifier(workspaceModifier, "alt")
  var appPrefix = app.toUpperCase() + " + "
  var workspacePrefix = "CTRL + " + workspace.toUpperCase() + " + "
  var appMask = app === "super" ? 64 : 8
  var workspaceMask = (workspace === "super" ? 64 : 8) | 4
  return [
    shortcut(appPrefix + "code:10", "App switcher next", 1, "apps", appMask, 10, ["1", "exclam"]),
    shortcut(appPrefix + "SHIFT + code:10", "App switcher prev", -1, "apps", appMask | 1, 10, ["1", "exclam"]),
    shortcut(appPrefix + "grave", "Window switcher next", 1, "windows", appMask, 49, ["grave", "quoteleft", "asciitilde"]),
    shortcut(appPrefix + "SHIFT + grave", "Window switcher prev", -1, "windows", appMask | 1, 49, ["grave", "quoteleft", "asciitilde"]),
    shortcut(workspacePrefix + "RIGHT", "Workspace switcher next", 1, "workspaces", workspaceMask, 114, ["right"]),
    shortcut(workspacePrefix + "LEFT", "Workspace switcher prev", -1, "workspaces", workspaceMask, 113, ["left"])
  ]
}

function occupants(bindings, spec, submap) {
  return bindings.filter(function(binding) { return bindingApplies(binding, spec.mask, submap) && !binding.mouse })
}

function conflicts(binding, spec) {
  var code = physicalBindingCode(binding)
  return binding.catch_all || code === 0 || code === spec.code
    || (code === null && spec.symbols.indexOf(String(binding.key).toLowerCase()) >= 0)
}

// Hyprland accepts uppercase binding names that hl.is_key_down requires as XKB keysyms.
var reportedKeysymAliases = {
  BACKSPACE: "BackSpace", DOWN: "Down", ESCAPE: "Escape", LEFT: "Left",
  PRINT: "Print", RIGHT: "Right", SPACE: "space", TAB: "Tab", UP: "Up"
}

function bindingChecks(bindings, spec, submap) {
  var relevant = occupants(bindings, spec, submap)
  var blocked = relevant.filter(function(binding) { return conflicts(binding, spec) })
  var physical = relevant.filter(function(binding) { return physicalBindingCode(binding) > 0 })
  // A layout can move a symbol away from its usual physical key, or assign a
  // different symbol to the main-row 1 binding. Check those at keypress too.
  var symbols = spec.chord.indexOf("code:") >= 0 ? relevant.filter(function(binding) {
    return physicalBindingCode(binding) === null && /^[A-Za-z0-9_]+$/.test(binding.key)
  }) : []
  return `{ conflicts = { ${blocked.map(bindingOwner).join(", ")} },
    physical = { ${physical.map(function(binding) {
      return "{ " + physicalBindingCode(binding) + ", " + bindingOwner(binding) + " }"
    }).join(", ")} }, symbols = { ${symbols.map(function(binding) {
      var keysym = reportedKeysymAliases[binding.key.toUpperCase()] || binding.key
      return "{ " + JSON.stringify(keysym) + ", " + bindingOwner(binding) + " }"
    }).join(", ")} } }`
}

function bindingSnapshotCommand(id) {
  var listing = "j/binds;/binds"
  return id ? listing + ";eval _G.harryxu_super_switcher_scan = " + JSON.stringify(id) : listing
}

var bindingStateCommand = `
    local function live(binding)
      return binding and tostring(binding) ~= "HL.Keybind(expired)"
    end
    local state = _G.harryxu_super_switcher_bindings or { global = {}, submap = {} }
    _G.harryxu_super_switcher_bindings = state
`

var escapeBindingCommand = `
    if not live(state.escape) then
      state.escape = hl.bind("Escape", function()
        hl.dispatch(hl.dsp.submap("reset"))
        hl.exec_cmd("omarchy-shell -q harryxu.super-switcher altTabCancel")
      end, { ignore_mods = true, description = "Cancel switcher" })
    else
      state.escape:set_enabled(true)
    end
`

function bindingCommand(appModifier, workspaceModifier, bindings, owner, scan) {
  var currentScan = scan ? "if _G.harryxu_super_switcher_scan ~= " + JSON.stringify(scan) + " then return end " : ""
  var specs = shortcutSpecs(appModifier, workspaceModifier).map(function(spec) {
    return `{
      chord = "${spec.chord}", description = "${spec.description}",
      global = ${bindingChecks(bindings, spec, "")},
      submap = ${bindingChecks(bindings, spec, submapName)},
      action = function() ${cycleCommand(spec.step, spec.mode, true, (spec.mask & 4) !== 0)} end
    }`
  }).join(", ")
  return currentScan + trackShortcutCommand() + bindingStateCommand + `
    ${owner ? "state.owner = " + JSON.stringify(owner) : ""}
    local specs = { ${specs} }
    local owned = {}
    for _, installed in ipairs({ state.global, state.submap }) do
      for _, binding in pairs(installed) do
        if live(binding) and binding.arg then owned[binding.arg] = true end
      end
    end
    state.available = owned
    state.checks = state.checks or { global = {}, submap = {} }
    local function configure(scope)
      local installed = state[scope]
      local active, checks = {}, {}
      state.checks[scope] = checks
      for _, spec in ipairs(specs) do
        local options = spec[scope]
        local free = true
        for _, arg in ipairs(options.conflicts) do
          if not owned[arg] then free = false break end
        end
        if free then
          local id = spec.chord .. " / " .. spec.description .. " / conflict-checked"
          checks[id] = options
          local binding = installed[id]
          if not live(binding) or binding:is_enabled() == nil then
            binding = hl.bind(spec.chord, function()
              local current = state.checks[scope][id]
              local key = shortcut.last_key
              if not current or not key then return { ok = false } end
              for _, candidate in ipairs(current.physical) do
                if candidate[1] == key and not state.available[candidate[2]] then return { ok = false } end
              end
              for _, candidate in ipairs(current.symbols) do
                if not state.available[candidate[2]] and hl.is_key_down(candidate[1]) then return { ok = false } end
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
    configure("global")
    hl.define_submap("${submapName}", function()
      configure("submap")
      ${escapeBindingCommand}
    end)
  `
}

function cleanupBindingsCommand(owner) {
  return `local scan = _G.harryxu_super_switcher_scan
    local prefix = ${JSON.stringify(owner + "-")}
    if scan and scan:sub(1, #prefix) == prefix then _G.harryxu_super_switcher_scan = nil end
    local state = _G.harryxu_super_switcher_bindings
    if not state or state.owner ~= ${JSON.stringify(owner)} then return end
    state.owner = nil
    ${submapCommand(false)}
    for _, installed in ipairs({ state.global, state.submap }) do
      for _, binding in pairs(installed) do
        if tostring(binding) ~= "HL.Keybind(expired)" then binding:set_enabled(false) end
      end
    end
    if state.escape and tostring(state.escape) ~= "HL.Keybind(expired)" then state.escape:set_enabled(false) end`
}

function submapCommand(active) {
  if (active) {
    // Escape works even for an IPC open before registration's first snapshot.
    return bindingStateCommand + `hl.define_submap("${submapName}", function()
      ${escapeBindingCommand}
    end) hl.dispatch(hl.dsp.submap("${submapName}"))`
  }
  // Never reset another application's submap during cleanup or shell startup.
  return "if hl.get_current_submap() == \"" + submapName + "\" then "
    + "hl.dispatch(hl.dsp.submap(\"reset\")) end"
}

function macosShortcutConfig(bindings, fresh) {
  var specs = [
    shortcut("SUPER + TAB", "Window switcher next", 1, "windows", 64, 23, ["tab", "iso_left_tab"]),
    shortcut("SUPER + SHIFT + TAB", "Window switcher prev", -1, "windows", 65, 23, ["tab", "iso_left_tab"]),
    shortcut("ALT + TAB", "Workspace switcher next", 1, "workspaces", 8, 23, ["tab", "iso_left_tab"]),
    shortcut("ALT + SHIFT + TAB", "Workspace switcher prev", -1, "workspaces", 9, 23, ["tab", "iso_left_tab"])
  ]
  var output = ["-- Super Switcher macOS preset for ~/.config/hypr/bindings.lua.",
    "-- Resolve the listed conflicts before enabling the commented-out declarations."]
  var verified = Boolean(bindings) && fresh !== false
  if (!verified) output.push("-- No recent binding report. Run the command again after the report refreshes.")
  specs.forEach(function(spec) {
    var blocked = bindings && bindings.filter(function(binding) {
      return binding && !binding.mouse && conflicts(binding, spec)
        && (bindingApplies(binding, spec.mask, "") || bindingApplies(binding, spec.mask, submapName))
    })
    output.push("", "-- " + spec.description + " (" + spec.chord + ")")
    if (blocked) blocked.forEach(function(binding) {
      var label = binding.description || binding.dispatcher || "Unidentified binding"
      var scope = binding.submap || "global"
      var detail = label + " in " + scope + " (modifier mask " + binding.modmask + ")"
      output.push("-- Conflict: " + detail.replace(/[\x00-\x1f\x7f]/g, " "))
    })
    var declaration = `do
  local function add_binding()
    hl.bind("${spec.chord}", function()
      local state, shortcut = _G.harryxu_super_switcher_bindings, _G.harryxu_super_switcher_shortcut
      if not state or not state.owner or not shortcut then return { ok = false } end
      ${cycleCommand(spec.step, spec.mode, true)}
      return { ok = true }
    end, { auto_consuming = true, description = "${spec.description} (macOS preset)" })
  end
  add_binding()
  hl.define_submap("${submapName}", add_binding)
end`
    output.push(!verified || blocked.length ? declaration.replace(/^/gm, "-- ") : declaration)
  })
  return output.join("\n")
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
  parseBindingSnapshot: parseBindingSnapshot, macosShortcutConfig: macosShortcutConfig,
  submapName: submapName, submapCommand: submapCommand,
  normalizeModifier: normalizeModifier, normalizeWorkspaceModifier: normalizeWorkspaceModifier,
  parseModifierConfig: parseModifierConfig,
  layerSetupCommand: layerSetupCommand, blurStateCommand: blurStateCommand
}
