const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const vm = require("node:vm")
const { execFileSync } = require("node:child_process")

const context = { module: { exports: {} } }
vm.runInNewContext(fs.readFileSync("SwitcherKeys.js", "utf8").replace(/^\.pragma library\s*/, ""), context)
const keys = context.module.exports
const plain = value => JSON.parse(JSON.stringify(value))
const holdThresholdMs = 60

function bindingCommand(appModifier, workspaceModifier, bindings = []) {
  return keys.bindingCommand(appModifier, workspaceModifier, bindings)
}

test("switcher layer setup only installs local stacking and animation rules", () => {
  const setup = keys.layerSetupCommand()
  execFileSync("lua", ["-"], { input: `
    local rules = {}
    hl = {
      layer_rule = function(rule) table.insert(rules, rule) end,
    }
    ${setup}
    ${setup}
    assert(#rules == 2)
    assert(rules[1].match.namespace == "^harryxu-super-switcher$")
    assert(rules[2].match.namespace == "^harryxu-super-switcher-system-backdrop$")
    assert(rules[2].order == 1)
    for _, rule in ipairs(rules) do
      assert(rule.no_anim == true and rule.animation == "none")
    end
  ` })
})

test("both blur modes respect the global blur setting and only system follows animations", () => {
  execFileSync("lua", ["-"], { input: `
    local options = {}
    hl = { get_config = function(key) return options[key] end }
    local function systemBlur() ${keys.blurStateCommand(true)} end
    local function explicitBlur() ${keys.blurStateCommand(false)} end
    for _, animations in ipairs({ false, true }) do
      for _, blur in ipairs({ false, true }) do
        options["animations.enabled"] = animations
        options["decoration.blur.enabled"] = blur
        assert(systemBlur() == (animations and blur))
        assert(explicitBlur() == blur)
      end
    end
  ` })
})

function lua(command, down = [], invokeBinding) {
  const prelude = `
local down = {${down.map(code => `[${JSON.stringify(code)}] = true`).join(",")}}
local bindings = {}
local nextBindRef = 0
local definingSubmap = ""
local currentSubmap = ""
local now = 0
local holdThreshold = ${holdThresholdMs}
local timer
local listeners = {}
local keyQueries = 0
hl = {
  is_key_down = function(code)
    assert(type(code) == "number" or code == "a" or code == "A"
      or code == "Control_L" or code == "Control_R",
      "Modifier keys must use physical codes to preserve per-device mappings")
    keyQueries = keyQueries + 1
    if code == "Control_L" then code = 37 elseif code == "Control_R" then code = 105 end
    return down[code] == true
  end,
  exec_cmd = function(command) print(command) end,
  on = function(event, callback)
    assert(event == "input.keyboard.key")
    listeners[callback] = true
    return { remove = function() listeners[callback] = nil end }
  end,
  timer = function(callback, options)
    assert(timer == nil, "The hold check should reuse its timer")
    assert(options.timeout == holdThreshold and options.type == "repeat")
    timer = { callback = callback, deadline = now + options.timeout,
      set_enabled = function(self, enabled)
        self.deadline = enabled and now + options.timeout or nil
      end,
      set_timeout = function(self, timeout) self.deadline = now + timeout end }
    return timer
  end,
  bind = function(chord, callback, options)
    nextBindRef = nextBindRef + 1
    local binding = {chord = chord, callback = callback, enabled = true,
      options = options or {}, submap = definingSubmap, arg = tostring(nextBindRef)}
    local function isRegistered()
      for _, current in ipairs(bindings) do if current == binding then return true end end
      return false
    end
    function binding:is_enabled()
      if isRegistered() then return self.enabled end
    end
    function binding:set_enabled(enabled)
      if isRegistered() then self.enabled = enabled end
    end
    table.insert(bindings, binding)
    return binding
  end,
  unbind = function(chord)
    for i = #bindings, 1, -1 do
      if bindings[i].chord == chord then table.remove(bindings, i) end
    end
  end,
  define_submap = function(name, callback)
    local previous = definingSubmap
    definingSubmap = name
    callback()
    definingSubmap = previous
  end,
  get_current_submap = function() return currentSubmap end,
  dsp = {
    submap = function(name) return function() currentSubmap = name == "reset" and "" or name end end,
    event = function(data) return function() print(data) end end,
  },
  dispatch = function(action) action() end,
}
local function keyEvent(code, event)
  -- Hyprland emits this event before updating hl.is_key_down or calling bindings.
  for callback in pairs(listeners) do callback(code, now, event) end
  down[code] = event == 1 or nil
end
local function findBinding(chord, submap)
  for _, binding in ipairs(bindings) do
    if binding.enabled and binding.chord == chord and binding.submap == (submap or "") then return binding end
  end
end
local function invoke(chord, submap, code)
  local binding = assert(findBinding(chord, submap), "Missing binding: " .. chord)
  local name = chord:match("[^ ]+$")
  local codes = { grave = 49, TAB = 23, LEFT = 113, RIGHT = 114, ["code:10"] = 10 }
  keyEvent(code or codes[name] or 9, 1)
  return binding.callback()
end
local function release(code)
  keyEvent(code, 0)
end
local function advance(ms)
  local endTime = now + ms
  while timer and timer.deadline and timer.deadline <= endTime do
    now = timer.deadline
    timer.deadline = now + holdThreshold
    timer.callback()
  end
  now = endTime
end
`
  return execFileSync("lua", ["-"], {
    input: prelude + command + (invokeBinding ? `\ninvoke(${JSON.stringify(invokeBinding)})` : ""),
    encoding: "utf8",
  }).trim()
}

for (const [label, code] of [["left Alt", 64], ["right Alt", 108], ["swapped left Win", 133], ["swapped right Win", 134]]) {
  test(`${label}: shortcut stays open while held and accepts after release`, () => {
    const dispatch = lua(bindingCommand(), [code], "ALT + code:10")
    assert.equal(dispatch, `harryxu.super-switcher press 1 ${code} apps 1`)
    const held = keys.parseHeldKeys(dispatch.split(" ").at(-3))
    assert.equal(lua(keys.releaseCommand(held, 9), [code]), "")
    assert.equal(lua(keys.releaseCommand(held, 9), []),
      "harryxu.super-switcher release 9")
  })
}

test("reverse switching ignores Shift and modifiers pressed after activation", () => {
  const dispatch = lua(bindingCommand(), [64, 50], "ALT + SHIFT + code:10")
  assert.equal(dispatch, "harryxu.super-switcher press -1 64 apps 1")
  const held = keys.parseHeldKeys("64")
  assert.equal(lua(keys.releaseCommand(held, 10), [64, 50, 133]), "")
  assert.equal(lua(keys.releaseCommand(held, 10), [50, 133]),
    "harryxu.super-switcher release 10")
})

test("both held Super positions must be released", () => {
  assert.equal(lua(keys.cycleCommand(1), [64, 134]),
    "omarchy-shell -q harryxu.super-switcher cycleHeld 1 64,134")
  assert.equal(lua(keys.releaseCommand([64, 134], 11), [134]), "")
})

test("holding A scopes application shortcuts in both directions and submaps", () => {
  for (const a of ["a", "A"]) {
    for (const modifier of [64, 108, 133, 134]) {
      for (const [chord, step] of [["ALT + code:10", 1], ["ALT + SHIFT + code:10", -1]]) {
        for (const submap of ["", keys.submapName]) {
          assert.equal(lua(`${bindingCommand()} invoke("${chord}", "${submap}")`, [modifier, a]),
            `harryxu.super-switcher press ${step} ${modifier} localApps 1`)
        }
      }
    }
  }
})

test("A does not change workspace switching", () => {
  assert.equal(lua(keys.cycleCommand(1, "workspaces"), [64, "a"]),
    "omarchy-shell -q harryxu.super-switcher workspaceCycleHeld 1 64")
})

test("releasing A restores the app scope only while Super remains held", () => {
  const command = keys.releaseCommand([133], 17, true, 3)
  assert.equal(lua(command, [133, "a"]),
    "omarchy-shell -q harryxu.super-switcher.switcher acceptAppScope 17 3 true")
  assert.equal(lua(command, [133]),
    "omarchy-shell -q harryxu.super-switcher.switcher acceptAppScope 17 3 false")
  for (const down of [[], ["a"]]) {
    assert.equal(lua(command, down),
      "harryxu.super-switcher release 17")
  }
})

test("a local quick tap keeps its captured scope when A and Super were released before focus", () => {
  assert.equal(lua(keys.cycleCommand(1), ["a", 133]),
    "omarchy-shell -q harryxu.super-switcher localCycleHeld 1 133")
  assert.equal(lua(keys.releaseCommand([133], 18, true, 4)),
    "harryxu.super-switcher release 18")
})

test("release before IPC/focus still accepts, and untrusted code lists are rejected", () => {
  assert.equal(lua(keys.cycleCommand(1), []),
    "omarchy-shell -q harryxu.super-switcher cycleHeld 1 none")
  assert.deepEqual(plain(keys.parseHeldKeys("none")), [])
  assert.equal(lua(keys.releaseCommand([], 12), []),
    "harryxu.super-switcher release 12")
  assert.deepEqual(plain(keys.parseHeldKeys("64,64,134")), [64, 134])
  for (const value of ["", "23", "64,", "64); os.exit()", "1e2", "-1"])
    assert.equal(keys.parseHeldKeys(value), null)
})

test("a short tap commits before the hold threshold, including release before IPC", () => {
  for (const code of [64, 133]) {
    const command = keys.pendingCommand([code], 19)
    const release = "harryxu.super-switcher release 19"
    assert.equal(lua(command + "\nassert(not timer and not next(listeners))"), release)
    assert.equal(lua(`${command}
      advance(holdThreshold - 20)
      release(23)
      assert(timer.deadline == holdThreshold and next(listeners) and keyQueries == 1)
      release(${code})
      assert(not timer.deadline and not next(listeners))
      advance(holdThreshold)
    `, [code, 23]), release)
  }
})

test("a held modifier requests the panel only at the threshold", () => {
  assert.equal(lua(`${keys.pendingCommand([133, 134], 20)}
    release(133)
    advance(holdThreshold - 1)
    assert(timer.deadline == holdThreshold and next(listeners))
    advance(1)
    assert(not timer.deadline and next(listeners))
    advance(holdThreshold)
  `, [133, 134]), "harryxu.super-switcher hold 20")
})

test("releasing just after the hold threshold commits before the panel gets keyboard focus", () => {
  assert.equal(lua(`${keys.pendingCommand([133], 20)}
    advance(holdThreshold + 5)
    release(133)
    assert(not timer.deadline and not next(listeners))
  `, [133]), ["harryxu.super-switcher hold 20",
    "harryxu.super-switcher release 20"].join("\n"))
})

test("only the focused panel's matching modifier check takes over release tracking", () => {
  const stale = keys.releaseCommand([133], 19, false, 1)
  const current = keys.releaseCommand([133], 20, false, 1)
  assert.equal(lua(`${keys.pendingCommand([133], 20)}
    advance(holdThreshold)
    do ${stale} end
    assert(next(listeners))
    do ${current} end
    assert(not next(listeners))
    release(133)
    do ${current} end
  `, [133]), ["harryxu.super-switcher hold 20",
    "harryxu.super-switcher release 20"].join("\n"))
})

test("the deadline checks the current modifier state if a release was missed", () => {
  assert.equal(lua(`${keys.pendingCommand([108], 23)}
    down[108] = nil
    advance(holdThreshold)
    assert(not timer.deadline and not next(listeners))
  `, [108]), "harryxu.super-switcher release 23")
})

test("a new pending session replaces the old modifier check and deadline", () => {
  assert.equal(lua(`
    do ${keys.pendingCommand([133], 21)} end
    advance(holdThreshold - 10)
    do ${keys.pendingCommand([64], 22)} end
    release(133)
    advance(holdThreshold - 1)
    assert(timer.deadline == 2 * holdThreshold - 10 and next(listeners))
    advance(1)
    assert(not timer.deadline and next(listeners))
  `, [64, 133]), "harryxu.super-switcher hold 22")
})

test("startup retries keep switcher bindings without duplicating Escape or removing user binds", () => {
  lua(`
    hl.bind("Escape", function() end)
    hl.bind("SUPER + mouse:272", function() end, {mouse = true})
    hl.bind("SUPER + mouse:273", function() end, {mouse = true})
    hl.define_submap("user-mode", function() hl.bind("Escape", function() end) end)
    ${bindingCommand()}
    ${bindingCommand()}
    ${bindingCommand()}
    assert(next(listeners) and not next(listeners, next(listeners)))
    assert(#bindings == 17, "Expected 4 user bindings and 13 switcher bindings")
    local counts = {}
    for _, binding in ipairs(bindings) do
      local key = binding.submap .. ":" .. binding.chord
      counts[key] = (counts[key] or 0) + 1
      if binding.submap == "${keys.submapName}" then
        assert(not binding.options.mouse, "Drag/resize must remain outside the switcher mode")
        assert(not binding.chord:find("mouse"), "Clicks and wheel events must reach QML")
      end
    end
    for _, map in ipairs({"", "${keys.submapName}"}) do
      assert(counts[map .. ":ALT + code:10"] == 1)
      assert(counts[map .. ":ALT + SHIFT + code:10"] == 1)
      assert(counts[map .. ":ALT + grave"] == 1)
      assert(counts[map .. ":ALT + SHIFT + grave"] == 1)
      assert(counts[map .. ":CTRL + ALT + RIGHT"] == 1)
      assert(counts[map .. ":CTRL + ALT + LEFT"] == 1)
    end
    assert(counts[":Escape"] == 1 and counts["user-mode:Escape"] == 1)
    assert(counts["${keys.submapName}:Escape"] == 1)
  `)
})

test("window shortcuts cycle in both submaps and ignore the app scope key", () => {
  for (const [chord, step] of [["ALT + grave", 1], ["ALT + SHIFT + grave", -1]]) {
    for (const submap of ["", keys.submapName]) {
      assert.equal(lua(`${bindingCommand()} invoke("${chord}", "${submap}")`, [64, "a", 49]),
        `harryxu.super-switcher press ${step} 64 windows 1`)
    }
  }
})

test("workspace shortcuts track Option and remapped Win positions through release in both submaps", () => {
  for (const code of [64, 108, 133, 134]) {
    for (const [chord, step] of [["CTRL + ALT + RIGHT", 1], ["CTRL + ALT + LEFT", -1]]) {
      for (const submap of ["", keys.submapName]) {
        const dispatch = lua(`${bindingCommand()} invoke("${chord}", "${submap}")`, [code, 37])
        assert.equal(dispatch, `harryxu.super-switcher press ${step} ${code} workspaces 1`)
        const held = keys.parseHeldKeys(dispatch.split(" ").at(-3))
        assert.equal(lua(keys.releaseCommand(held, 15), [code]), "")
        assert.equal(lua(keys.releaseCommand(held, 15), [37]),
          "harryxu.super-switcher release 15")
      }
    }
  }
})

test("workspace quick release follows the same release-before-focus path", () => {
  assert.equal(lua(keys.cycleCommand(-1, "workspaces")),
    "omarchy-shell -q harryxu.super-switcher workspaceCycleHeld -1 none")
})

test("submap navigation preserves per-device modifier tracking in both directions", () => {
  for (const [chord, step] of [["ALT + code:10", 1], ["ALT + SHIFT + code:10", -1]]) {
    assert.equal(lua(`${bindingCommand()} ${keys.submapCommand(true)}
      assert(currentSubmap == "${keys.submapName}")
      invoke("${chord}", currentSubmap)`, [64]),
    `harryxu.super-switcher press ${step} 64 apps 1`)
  }
})

test("shortcut repeat tracks the physical press through submap entry and stops on release", () => {
  lua(`${bindingCommand()}
    local function firstHeld() ${keys.shortcutHeldCommand(1)} end
    local function secondHeld() ${keys.shortcutHeldCommand(2)} end
    invoke("ALT + grave", "", 94)
    assert(not firstHeld())
    ${keys.submapCommand(true)}
    assert(firstHeld())
    release(64)
    assert(firstHeld(), "The other captured modifier is still held")
    release(94)
    keyEvent(94, 1)
    assert(not firstHeld(), "A released press must stay invalid even if the key is down again")
    invoke("ALT + SHIFT + grave", currentSubmap, 94)
    assert(not firstHeld() and secondHeld())
    release(134)
    keyEvent(134, 1)
    assert(not secondHeld(), "Re-pressing a modifier cannot revive the old shortcut")
  `, [64, 134])
})

test("Escape restores global bindings before contacting the shell, even with Super held", () => {
  assert.equal(lua(`${keys.submapCommand(true)}
    for _, binding in ipairs(bindings) do
      if binding.submap == currentSubmap and binding.chord == "Escape" then
        assert(binding.options.ignore_mods)
      end
    end
    local exec = hl.exec_cmd
    hl.exec_cmd = function(command)
      assert(currentSubmap == "", "Recovery must not depend on a live shell")
      exec(command)
    end
    invoke("Escape", currentSubmap)`), "omarchy-shell -q harryxu.super-switcher altTabCancel")
})

test("cleanup leaves the switcher mode and does not reset someone else's mode", () => {
  lua(`${keys.submapCommand(true)}
    ${keys.submapCommand(false)}
    assert(currentSubmap == "")
    currentSubmap = "user-mode"
    ${keys.submapCommand(false)}
    assert(currentSubmap == "user-mode")`)
})

test("modifier config accepts saved settings and reports the new default base modifiers", () => {
  assert.deepEqual(plain(keys.parseModifierConfig("alt super\n")), { apps: "alt", workspaces: "super" })
  assert.deepEqual(plain(keys.parseModifierConfig("OPT ctrl+Super")), { apps: "alt", workspaces: "super" })
  assert.deepEqual(plain(keys.parseModifierConfig("super alt")), { apps: "super", workspaces: "alt" })
  for (const value of ["", "alt alt", "alt ctrl+alt", "super", "ctrl alt", "alt super extra"]) {
    assert.deepEqual(plain(keys.parseModifierConfig(value)), { apps: "alt", workspaces: "alt" })
  }
  assert.equal(keys.normalizeWorkspaceModifier("ctrl+ctrl+alt"), "")
})

function reportedBinding(key, modmask, fields = {}) {
  return { key, modmask, submap: "", keycode: 0, catch_all: false, ignore_mods: false, ...fields }
}

test("changing modifiers only disables the switcher's own handles", () => {
  const userBindings = [reportedBinding("grave", 8, { dispatcher: "__lua", arg: "1" })]
  lua(`
    local user = hl.bind("ALT + grave", function() end)
    ${bindingCommand("alt", "alt", userBindings)}
    assert(findBinding("ALT + code:10") and findBinding("CTRL + ALT + RIGHT"))
    assert(findBinding("ALT + grave") == user)
    ${bindingCommand("super", "super", userBindings)}
    assert(not findBinding("ALT + code:10") and not findBinding("CTRL + ALT + RIGHT"))
    assert(findBinding("SUPER + code:10") and findBinding("CTRL + SUPER + RIGHT"))
    assert(findBinding("ALT + grave") == user)
    ${bindingCommand("alt", "alt", userBindings)}
    assert(findBinding("ALT + code:10") and not findBinding("SUPER + code:10"))
    assert(findBinding("CTRL + ALT + LEFT") and not findBinding("CTRL + SUPER + LEFT"))
  `)
})

test("a complete report leaves stock actions intact and registers the new default chords", () => {
  const stock = [reportedBinding("TAB", 64, { description: "Next workspace" }),
    reportedBinding("", 64, { keycode: 10, description: "Switch to workspace 1" }),
    reportedBinding("LEFT", 64, { description: "Focus left" }), reportedBinding("RIGHT", 64),
    reportedBinding("grave", 64, { description: "Toggle Quake console" })]
  assert.equal(lua(`
    local stock = hl.bind("SUPER + TAB", function() print("stock") end)
    hl.unbind = function() error("Registration cannot delete a chord") end
    local function apply() ${keys.bindingCommand("alt", "alt", stock, "owner", "owner-1")} end
    apply()
    assert(not findBinding("ALT + code:10"))
    _G.harryxu_super_switcher_scan = "owner-1"
    apply()
    assert(findBinding("ALT + code:10") and findBinding("ALT + SHIFT + code:10"))
    assert(findBinding("CTRL + ALT + RIGHT") and findBinding("CTRL + ALT + LEFT"))
    assert(not findBinding("ALT + RIGHT") and not findBinding("ALT + LEFT"))
    assert(findBinding("ALT + grave") and findBinding("ALT + SHIFT + grave"))
    invoke("SUPER + TAB")
    ${keys.cleanupBindingsCommand("owner")}
    assert(stock:is_enabled() and not findBinding("ALT + code:10"))
    assert(not findBinding("Escape", "${keys.submapName}"))
    assert(not _G.harryxu_super_switcher_scan)
  `), "stock")
})

test("missing modifier flags never make a stock-looking conflict safe", () => {
  const unknown = (key, mask, fields) => reportedBinding(key, mask, { ignore_mods: undefined, ...fields })
  const bindings = [unknown("", 64, { keycode: 10, description: "Switch to workspace 1", dispatcher: "__lua", arg: "12" }),
    unknown("LEFT", 64, { description: "Focus left" }),
    unknown("RIGHT", 64, { description: "Focus right" }), unknown("grave", 64, { description: "Toggle Quake console" })]
  lua(`
    ${bindingCommand("alt", "alt", bindings)}
    for _, chord in ipairs({"ALT + code:10", "ALT + SHIFT + code:10", "ALT + grave",
        "ALT + SHIFT + grave", "CTRL + ALT + RIGHT", "CTRL + ALT + LEFT"}) do
      assert(not findBinding(chord), chord)
      assert(findBinding(chord, "${keys.submapName}"), chord)
    end
  `)
})

test("symbol, physical and universal conflicts only block the applicable directions", () => {
  const bindings = [reportedBinding("1", 8), reportedBinding("", 12, { keycode: 114 }),
    reportedBinding("quoteleft", 4, { submap: "other", submap_universal: true, ignore_mods: true }),
    reportedBinding("LEFT", 12, { submap: "other" })]
  lua(`
    ${bindingCommand("alt", "alt", bindings)}
    assert(not findBinding("ALT + code:10"))
    assert(findBinding("ALT + SHIFT + code:10"))
    assert(not findBinding("CTRL + ALT + RIGHT"))
    assert(findBinding("CTRL + ALT + LEFT"))
    for _, scope in ipairs({"", "${keys.submapName}"}) do
      assert(not findBinding("ALT + grave", scope) and not findBinding("ALT + SHIFT + grave", scope))
    end
  `)
})

test("a later scan detects a new conflict without deleting any binding across submaps", () => {
  const global = reportedBinding("grave", 8, { dispatcher: "__lua", arg: "1" })
  const late = reportedBinding("grave", 8, { dispatcher: "__lua", arg: "15", submap: "user" })
  const owned = reportedBinding("grave", 8, { dispatcher: "__lua", arg: "4" })
  lua(`
    local before = hl.bind("ALT + grave", function() end)
    ${bindingCommand("alt", "alt", [global])}
    local added
    hl.define_submap("user", function()
      added = hl.bind("ALT + grave", function() end)
    end)
    ${bindingCommand("alt", "alt", [global, late, owned])}
    assert(before:is_enabled() and added:is_enabled())
    assert(findBinding("ALT + grave") == before)
    assert(findBinding("ALT + grave", "user") == added)
  `)
})

test("a shortcut added after the registration scan cannot dispatch an unchecked switch", () => {
  const before = [reportedBinding("TAB", 64)]
  const registered = reportedBinding("grave", 8, { dispatcher: "__lua", arg: "3" })
  const late = reportedBinding("grave", 8, { dispatcher: "__lua", arg: "51" })
  const events = lua(`
    _G.harryxu_super_switcher_scan = "owner-1"
    ${keys.bindingCommand("alt", "alt", before, "owner", "owner-1")}
    local other = hl.bind("ALT + grave", function() print("custom action") end)
    invoke("ALT + grave")
    other.callback()
  `, [64]).split("\n")
  assert.match(events[0], /^harryxu\.super-switcher check owner-1 [0-9,]+ 1 64 windows 1$/)
  assert.equal(events[1], "custom action")
  assert(!keys.bindingSnapshotMatches(before, [...before, late]))
  assert(keys.bindingSnapshotMatches(before, [...before, registered], ["3"]))
  assert(!keys.bindingSnapshotMatches(before, [...before, registered, late], ["3"]))
  assert(!keys.bindingSnapshotMatches(before, null, ["3"]))
})

for (const dispatcher of ["__lua", "function: 0x55f3da4e1dd0"]) {
  test(`a subsequent scan recognizes only retained Lua callbacks reported as ${dispatcher}`, () => {
    const owned = reportedBinding("", 8, { keycode: 10, dispatcher, arg: "2", ignore_mods: undefined })
    const user = reportedBinding("RIGHT", 12, { dispatcher, arg: "1" })
    lua(`
      local user = hl.bind("CTRL + ALT + RIGHT", function() end)
      ${bindingCommand("alt", "alt", [user])}
      local first = assert(findBinding("ALT + code:10"))
      ${bindingCommand("alt", "alt", [owned, user])}
      assert(first:is_enabled() and findBinding("ALT + code:10") == first)
      assert(findBinding("ALT + SHIFT + code:10"))
      assert(user:is_enabled() and findBinding("CTRL + ALT + RIGHT") == user)
    `)
  })
}

test("physical bindings on alternate layouts take priority at keypress", () => {
  const bindings = [reportedBinding("section", 8), reportedBinding("", 8, { keycode: 51 })]
  assert.equal(lua(`
    ${bindingCommand("alt", "alt", bindings)}
    local isDown = hl.is_key_down
    hl.is_key_down = function(key)
      if key == "section" then return true end
      return isDown(key)
    end
    assert(not invoke("ALT + code:10").ok)
    assert(not invoke("ALT + grave", "", 51).ok)
    assert(invoke("ALT + grave", "", 49).ok)
  `, [64]), "harryxu.super-switcher press 1 64 windows 1")
})

test("uppercase bind report names are queried using XKB keysyms", () => {
  const bindings = ["TAB", "PRINT", "SPACE"].map(key => reportedBinding(key, 8))
  assert.equal(lua(`
    ${bindingCommand("alt", "alt", bindings)}
    local original = hl.is_key_down
    local heldSymbol = nil
    hl.is_key_down = function(key)
      if type(key) == "string" and #key > 1 then
        assert(key == "Tab" or key == "Print" or key == "space", "Unknown keysym: " .. key)
        return key == heldSymbol
      end
      return original(key)
    end
    for _, symbol in ipairs({"Tab", "Print", "space"}) do
      heldSymbol = symbol
      assert(not invoke("ALT + code:10").ok)
    end
    heldSymbol = nil
    assert(invoke("ALT + code:10").ok)
  `, [64]), "harryxu.super-switcher press 1 64 apps 1")
})

test("workspace repeat stops when Ctrl is released but Alt still owns the selection", () => {
  assert.equal(lua(`
    ${bindingCommand()}
    invoke("CTRL + ALT + RIGHT")
    ${keys.submapCommand(true)}
    local function held() ${keys.shortcutHeldCommand(1)} end
    assert(held())
    release(37)
    assert(not held())
    ${keys.releaseCommand([64], 2)}
  `, [37, 64]), "harryxu.super-switcher press 1 64 workspaces 1")
})

test("the batch report recovers Lua keycodes hidden from JSON and skips opaque physical conflicts", () => {
  const raw = [reportedBinding("", 8, { dispatcher: "__lua", arg: "12" }),
    reportedBinding("", 12, { dispatcher: "__lua", arg: "13" })]
  const text = ["ALT + code:10", "CTRL + ALT + code:113"].map((key, index) => [
    "bindd", `\tmodmask: ${raw[index].modmask}`, "\tsubmap: ", `\tkey: ${key}`, "\tkeycode: 0", "\tcatchall: false",
    "\tdescription: User shortcut", "\tdispatcher: __lua", `\targ: ${index + 12}`,
  ].join("\n")).join("\n\n")
  const report = keys.parseBindingSnapshot(JSON.stringify(raw) + "\n\n\n" + text)
  assert.deepEqual(plain(report.map(binding => binding.keycode)), [10, 113])
  lua(`
    ${bindingCommand("alt", "alt", report)}
    assert(not findBinding("ALT + code:10") and not findBinding("CTRL + ALT + LEFT"))
    assert(findBinding("ALT + grave") and findBinding("CTRL + ALT + RIGHT"))
    ${bindingCommand("alt", "alt", keys.parseBindingSnapshot(JSON.stringify(raw) + "\n\n\ntruncated"))}
    assert(not findBinding("ALT + grave") and not findBinding("CTRL + ALT + RIGHT"))
  `)
})

test("text flags distinguish exact masks from ignore_mods and preserve unrelated shortcuts", () => {
  const raw = [reportedBinding("", 64, { keycode: 10, ignore_mods: undefined }),
    reportedBinding("quoteleft", 4, { ignore_mods: undefined })]
  const text = [
    "bind\n\tflags: \n\tmodmask: 64\n\tsubmap: \n\tkey: SUPER + code:10\n\tkeycode: 10\n\tcatchall: false\n\tdescription: Number",
    "bind\n\tflags: locked, ignore_mods\n\tmodmask: 4\n\tsubmap: \n\tkey: quoteleft\n\tkeycode: 0\n\tcatchall: false\n\tdescription: Grave",
  ].join("\n\n")
  const report = keys.parseBindingSnapshot(JSON.stringify(raw) + "\n\n\n" + text)
  assert.deepEqual(plain(report.map(binding => binding.ignore_mods)), [false, true])
  lua(`
    ${bindingCommand("alt", "alt", report)}
    assert(findBinding("ALT + code:10"))
    assert(not findBinding("ALT + grave") and not findBinding("ALT + SHIFT + grave"))
  `)
})

test("an in-place update disables legacy callbacks without changing foreign bindings", () => {
  lua(`
    local legacy = hl.bind("SUPER + TAB", function() error("Old callback") end)
    local foreign = hl.bind("SUPER + TAB", function() end)
    _G.harryxu_super_switcher_bindings = {global = {legacy}, submap = {}, overrides = {true}}
    ${keys.bindingCommand("alt", "alt", [], "updated")}
    assert(not legacy:is_enabled() and foreign:is_enabled())
    ${keys.cleanupBindingsCommand("updated")}
    assert(foreign:is_enabled())
  `)
})

test("macOS configuration dispatches app, window, and workspace switching when the plugin is enabled", () => {
  assert.equal(lua(`
    dofile("preset-macos.lua")
    assert(not invoke("SUPER + TAB").ok, "The snippet yields when the plugin is disabled")
    ${keys.bindingCommand("alt", "alt", [], "owner")}
    invoke("SUPER + TAB")
    invoke("SUPER + code:49", "", 49)
    release(133)
    keyEvent(64, 1)
    invoke("ALT + TAB")
    ${keys.submapCommand(true)}
    release(64)
    keyEvent(133, 1)
    invoke("SUPER + SHIFT + TAB", currentSubmap)
    invoke("SUPER + SHIFT + code:49", currentSubmap, 49)
    release(133)
    keyEvent(64, 1)
    invoke("ALT + SHIFT + TAB", currentSubmap)
    ${keys.cleanupBindingsCommand("owner")}
    assert(not invoke("ALT + SHIFT + TAB").ok)
  `, [133]), [
    "harryxu.super-switcher press 1 133 apps 1",
    "harryxu.super-switcher press 1 133 windows 2",
    "harryxu.super-switcher press 1 64 workspaces 3",
    "harryxu.super-switcher press -1 133 apps 4",
    "harryxu.super-switcher press -1 133 windows 5",
    "harryxu.super-switcher press -1 64 workspaces 6",
  ].join("\n"))
})

test("the macOS preset takes the place of automatic switcher shortcuts only", () => {
  assert.equal(lua(`
    local function register()
      ${keys.bindingCommand("alt", "alt", [], "owner")}
    end
    local defaults = {
      "ALT + code:10", "ALT + SHIFT + code:10", "ALT + grave", "ALT + SHIFT + grave",
      "CTRL + ALT + RIGHT", "CTRL + ALT + LEFT",
    }
    register()
    local other = hl.bind("ALT + code:10", function() end)
    dofile("preset-macos.lua")
    register()
    register()
    for _, scope in ipairs({"", "${keys.submapName}"}) do
      for _, chord in ipairs(defaults) do
        local binding = findBinding(chord, scope)
        assert(not binding or binding == other, "Still registered: " .. chord .. " in " .. scope)
      end
      assert(findBinding("SUPER + TAB", scope))
    end
    assert(other:is_enabled())
    assert(findBinding("Escape", "${keys.submapName}"))

    -- Simulate reloading Hyprland without the preset include.
    for i = #bindings, 1, -1 do table.remove(bindings, i) end
    register()
    for _, scope in ipairs({"", "${keys.submapName}"}) do
      for _, chord in ipairs(defaults) do assert(findBinding(chord, scope)) end
      assert(not findBinding("SUPER + TAB", scope))
    end
  `), "")
})

test("the macOS output includes copy instructions and loads the installed preset", () => {
  const include = keys.macosShortcutConfig()
  assert.match(include, /^-- Paste both lines[^\n]*bindings\.lua[^\n]*hyprctl reload\.\ndofile\([^\n]*\)$/)
  assert.equal(lua(`
    local chords = {
      "SUPER + TAB", "SUPER + SHIFT + TAB", "SUPER + code:49", "SUPER + SHIFT + code:49",
      "ALT + TAB", "ALT + SHIFT + TAB",
    }
    local function stock() error("A stock binding was left in the preset") end
    for _, chord in ipairs(chords) do hl.bind(chord, stock) end
    hl.bind("ALT + TAB", stock)
    hl.bind("ALT + SHIFT + TAB", stock)
    hl.define_submap("custom", function() hl.bind("ALT + TAB", stock) end)
    local other = hl.bind("ALT + code:10", function() end)
    local loadPreset = dofile
    local function applyPreset(configHome)
      local os = { getenv = function(name)
        if name == "XDG_CONFIG_HOME" then return configHome end
        if name == "HOME" then return "/home/user" end
      end }
      local function dofile(path)
        assert(path == (configHome or "/home/user/.config") .. "/omarchy/plugins/harryxu.super-switcher/preset-macos.lua")
        loadPreset("preset-macos.lua")
      end
      ${include}
    end
    applyPreset(nil)
    applyPreset("/home/user/custom config")
    for _, chord in ipairs(chords) do
      for _, scope in ipairs({"", "${keys.submapName}"}) do
        local preset = assert(findBinding(chord, scope))
        assert(preset.options.description:find("macOS preset", 1, true))
      end
    end
    assert(#bindings == 13)
    assert(findBinding("ALT + code:10") == other)
  `), "")
})
