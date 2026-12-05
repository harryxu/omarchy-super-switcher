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
    assert(type(code) == "number" or code == "a" or code == "A",
      "Modifier keys must use physical codes to preserve per-device mappings")
    keyQueries = keyQueries + 1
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
local function invoke(chord, submap, code)
  for _, binding in ipairs(bindings) do
    if binding.enabled and binding.chord == chord and binding.submap == (submap or "") then
      keyEvent(code or (chord:find("grave") and 49 or 23), 1)
      return binding.callback()
    end
  end
  error("Missing binding: " .. chord)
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

for (const [label, code] of [["left Super", 133], ["right Super", 134], ["swapped left Alt", 64], ["swapped right Alt", 108]]) {
  test(`${label}: shortcut stays open while held and accepts after release`, () => {
    const dispatch = lua(bindingCommand(), [code, 23], "SUPER + TAB")
    assert.equal(dispatch, `harryxu.super-switcher press 1 ${code} apps 1`)
    const held = keys.parseHeldKeys(dispatch.split(" ").at(-3))
    assert.equal(lua(keys.releaseCommand(held, 9), [code]), "")
    assert.equal(lua(keys.releaseCommand(held, 9), []),
      "harryxu.super-switcher release 9")
  })
}

test("reverse switching ignores Shift, and unrelated Alt cannot prolong the session", () => {
  const dispatch = lua(bindingCommand(), [64, 50, 23], "SUPER + SHIFT + TAB")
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
      for (const [chord, step] of [["SUPER + TAB", 1], ["SUPER + SHIFT + TAB", -1]]) {
        for (const submap of ["", keys.submapName]) {
          assert.equal(lua(`${bindingCommand()} invoke("${chord}", "${submap}")`, [modifier, a, 23]),
            `harryxu.super-switcher press ${step} ${modifier} localApps 1`)
        }
      }
    }
  }
})

test("A does not change Alt+Tab workspace switching", () => {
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
      assert(counts[map .. ":SUPER + TAB"] == 1)
      assert(counts[map .. ":SUPER + SHIFT + TAB"] == 1)
      assert(counts[map .. ":SUPER + grave"] == 1)
      assert(counts[map .. ":SUPER + SHIFT + grave"] == 1)
      assert(counts[map .. ":ALT + TAB"] == 1)
      assert(counts[map .. ":ALT + SHIFT + TAB"] == 1)
    end
    assert(counts[":Escape"] == 1 and counts["user-mode:Escape"] == 1)
    assert(counts["${keys.submapName}:Escape"] == 1)
  `)
})

test("window shortcuts cycle in both submaps and ignore the app scope key", () => {
  for (const [chord, step] of [["SUPER + grave", 1], ["SUPER + SHIFT + grave", -1]]) {
    for (const submap of ["", keys.submapName]) {
      assert.equal(lua(`${bindingCommand()} invoke("${chord}", "${submap}")`, [64, "a", 49]),
        `harryxu.super-switcher press ${step} 64 windows 1`)
    }
  }
})

test("workspace shortcuts track Option and remapped Win positions through release in both submaps", () => {
  for (const code of [64, 108, 133, 134]) {
    for (const [chord, step] of [["ALT + TAB", 1], ["ALT + SHIFT + TAB", -1]]) {
      for (const submap of ["", keys.submapName]) {
        const dispatch = lua(`${bindingCommand()} invoke("${chord}", "${submap}")`, [code, 23, 50])
        assert.equal(dispatch, `harryxu.super-switcher press ${step} ${code} workspaces 1`)
        const held = keys.parseHeldKeys(dispatch.split(" ").at(-3))
        assert.equal(lua(keys.releaseCommand(held, 15), [code]), "")
        assert.equal(lua(keys.releaseCommand(held, 15), [23, 50]),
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
  for (const [chord, step] of [["SUPER + TAB", 1], ["SUPER + SHIFT + TAB", -1]]) {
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
    invoke("SUPER + grave", "", 94)
    assert(not firstHeld())
    ${keys.submapCommand(true)}
    assert(firstHeld())
    release(64)
    assert(firstHeld(), "The other captured modifier is still held")
    release(94)
    keyEvent(94, 1)
    assert(not firstHeld(), "A released press must stay invalid even if the key is down again")
    invoke("SUPER + SHIFT + grave", currentSubmap, 94)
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

test("modifier config parsing normalizes valid pairs and falls back to defaults", () => {
  assert.deepEqual(plain(keys.parseModifierConfig("alt super\n")), { apps: "alt", workspaces: "super" })
  assert.deepEqual(plain(keys.parseModifierConfig("OPT Super")), { apps: "alt", workspaces: "super" })
  assert.deepEqual(plain(keys.parseModifierConfig("super alt")), { apps: "super", workspaces: "alt" })
  for (const invalid of ["", "super", "super super", "alt alt", "ctrl alt", "alt super extra"]) {
    assert.deepEqual(plain(keys.parseModifierConfig(invalid)), { apps: "super", workspaces: "alt" })
  }
})

test("custom modifier configuration swaps switcher bindings while keeping user shortcuts", () => {
  const userBindings = [
    { key: "grave", modmask: 8, submap: "", dispatcher: "__lua", arg: "2", ignore_mods: false },
    { key: "grave", modmask: 64, submap: "user-mode", dispatcher: "__lua", arg: "3" },
    { key: "grave", modmask: 8, submap: "user-mode", dispatcher: "__lua", arg: "4" },
  ]
  lua(`
    hl.bind("SUPER + mouse:272", function() end, {mouse = true})
    hl.bind("ALT + grave", function() end, {description = "User global shortcut"})
    hl.define_submap("user-mode", function()
      hl.bind("SUPER + grave", function() end, {description = "User submap shortcut"})
      hl.bind("ALT + grave", function() end, {description = "User submap shortcut"})
    end)
    local function checkUserShortcuts()
      local user = {}
      for _, binding in ipairs(bindings) do
        if binding.enabled and binding.options.description and binding.options.description:find("^User ") then
          user[binding.submap .. ":" .. binding.chord] = true
        end
      end
      assert(user[":ALT + grave"], "A modifier change removed a user binding in the default submap")
      assert(user["user-mode:SUPER + grave"] and user["user-mode:ALT + grave"],
        "Registration removed a user binding in another submap")
    end
    ${bindingCommand("super", "alt", userBindings)}
    ${bindingCommand("alt", "super", userBindings)}
    checkUserShortcuts()
    local counts = {}
    for _, binding in ipairs(bindings) do
      if binding.enabled and binding.options.description and binding.options.description:find("switcher") then
        local key = binding.submap .. ":" .. binding.chord
        counts[key] = (counts[key] or 0) + 1
      end
    end
    for _, map in ipairs({"", "${keys.submapName}"}) do
      assert(counts[map .. ":ALT + TAB"] == 1)
      assert(counts[map .. ":ALT + SHIFT + TAB"] == 1)
      assert(counts[map .. ":ALT + SHIFT + grave"] == 1)
      assert(counts[map .. ":SUPER + TAB"] == 1)
      assert(counts[map .. ":SUPER + SHIFT + TAB"] == 1)
      assert(counts[map .. ":SUPER + grave"] == nil)
      assert(counts[map .. ":SUPER + SHIFT + grave"] == nil)
    end
    assert(counts[":ALT + grave"] == nil)
    assert(counts["${keys.submapName}:ALT + grave"] == 1)
    ${bindingCommand("super", "alt", userBindings)}
    checkUserShortcuts()
    local restored = {}
    for _, binding in ipairs(bindings) do
      if binding.enabled and binding.options.description and binding.options.description:find("switcher") then
        local key = binding.submap .. ":" .. binding.chord
        restored[key] = (restored[key] or 0) + 1
      end
    end
    for _, map in ipairs({"", "${keys.submapName}"}) do
      assert(restored[map .. ":SUPER + grave"] == 1)
      assert(restored[map .. ":SUPER + SHIFT + grave"] == 1)
      assert(restored[map .. ":ALT + grave"] == nil)
      assert(restored[map .. ":ALT + SHIFT + grave"] == nil)
    end
  `)

  for (const [chord, step, mode] of [
    ["ALT + TAB", 1, "apps"],
    ["ALT + SHIFT + TAB", -1, "apps"],
    ["ALT + grave", 1, "windows"],
    ["ALT + SHIFT + grave", -1, "windows"],
    ["SUPER + TAB", 1, "workspaces"],
    ["SUPER + SHIFT + TAB", -1, "workspaces"]
  ]) {
    assert.equal(lua(`${bindingCommand("alt", "super")} ${keys.submapCommand(true, "alt", "super")}
      invoke("${chord}", "${keys.submapName}")`, [64]),
      `harryxu.super-switcher press ${step} 64 ${mode} 1`)
  }
})

test("global bindings skip stock and universal conflicts and recognize their own Lua handles", () => {
  const stock = { key: "TAB", modmask: 64, submap: "", dispatcher: "__lua", arg: "1", ignore_mods: false }
  const universal = { key: "Grave", modmask: 64, submap: "user-mode", submap_universal: "true", dispatcher: "exec", arg: "2" }
  // The first two bindings belong to other code. The first switcher handle is
  // the remaining app shortcut, Super+Shift+Tab.
  const owned = { key: "TAB", modmask: 65, submap: "", dispatcher: "__lua", arg: "3" }
  lua(`
    local stock = hl.bind("SUPER + TAB", function() end, {description = "Next workspace"})
    local universal
    hl.define_submap("user-mode", function()
      universal = hl.bind("SUPER + grave", function() end, {submap_universal = true})
    end)
    ${bindingCommand("super", "alt", [stock, universal])}
    ${bindingCommand("super", "alt", [stock, universal, owned])}
    local global = _G.harryxu_super_switcher_bindings.global
    assert(stock:is_enabled() and universal:is_enabled())
    assert(not global["SUPER + TAB / App switcher next / keycode"])
    assert(not global["SUPER + grave / Window switcher next / keycode"])
    assert(global["SUPER + SHIFT + TAB / App switcher prev / keycode"]:is_enabled())
    assert(global["ALT + TAB / Workspace switcher next / keycode"]:is_enabled())
    ${keys.submapCommand(true)}
    assert(not global["SUPER + TAB / App switcher next / keycode"])
    local submap = _G.harryxu_super_switcher_bindings.submap
    assert(submap["SUPER + TAB / App switcher next / keycode"]:is_enabled())
    assert(not submap["SUPER + grave / Window switcher next / keycode"])
  `)
})

test("a fresh stock shortcut is replaced only in the global submap", () => {
  const stock = {key: "TAB", modmask: 64, submap: "", submap_universal: "false",
    dispatcher: "__lua", arg: "1", description: "Next workspace"}
  const otherStock = {...stock, modmask: 68, arg: "2", description: "Former workspace"}
  const occupied = (binding, message) => {
    const command = keys.bindingCommand("super", "alt", [stock, otherStock, binding], "test", "scan")
    assert.equal(lua(`
      _G.harryxu_super_switcher_scan = "scan"
      local original = hl.bind("SUPER + TAB", function() print("stock") end)
      hl.unbind = function() error("must leave ${message} alone") end
      ${command}
      assert(original:is_enabled())
      invoke("SUPER + TAB")
    `), "stock")
  }
  occupied({...stock, submap: "user", arg: "3"}, "the same chord in another submap")
  occupied({...stock, arg: "3", description: "Custom event"}, "custom shortcut")
  occupied({key: "", keycode: 23, submap: "", modmask: 4, ignore_mods: true}, "physical conflict")
  occupied({key: "", keycode: 0, submap: "", modmask: 64}, "an unidentified physical conflict")
  occupied({key: "", keycode: 0, submap: "user", modmask: 0, submap_universal: "true"},
    "an unidentified universal physical conflict with missing flags")
  occupied({key: "TAB", submap: "", modmask: 4}, "ambiguous modifier behavior")

  const unrelated = {key: "", keycode: 0, submap: "user", modmask: 64}
  const command = keys.bindingCommand("super", "alt", [stock, otherStock, unrelated], "test", "scan")
  assert.equal(lua(`
    local original = hl.bind("SUPER + TAB", function() error("stock fired") end)
    local other = hl.bind("SUPER + CTRL + TAB", function() end)
    local function apply() ${command} end
    apply()
    assert(original:is_enabled(), "a stale scan cannot remove bindings")
    _G.harryxu_super_switcher_scan = "scan"
    apply()
    assert(original:is_enabled() == nil and other:is_enabled())
    invoke("SUPER + TAB")
    ${keys.cleanupBindingsCommand("test")}
  `), "harryxu.super-switcher press 1 none apps 1\nhyprctl reload")
})

test("the native physical grave shortcut remains usable after another scan", () => {
  const stock = {key: "", keycode: 49, modmask: 64, submap: "", submap_universal: "false",
    dispatcher: "__lua", arg: "1", description: "Toggle Quake console"}
  const first = keys.bindingCommand("super", "alt", [stock], "test", "scan")
  // The first scan also installs two app bindings before it reaches grave.
  const own = {...stock, arg: "4", description: "Window switcher next"}
  const retry = keys.bindingCommand("super", "alt", [own], "test", "scan")
  const alternateLayout = keys.bindingCommand("super", "alt", [own, {
    key: "section", submap: "", modmask: 64, dispatcher: "exec",
  }], "test", "scan")
  assert.equal(lua(`
    _G.harryxu_super_switcher_scan = "scan"
    hl.bind("SUPER + code:49", function() error("stock fired") end)
    ${first}
    invoke("SUPER + code:49", "", 49)
    ${retry}
    invoke("SUPER + code:49", "", 49)
    ${alternateLayout}
    local isDown = hl.is_key_down
    hl.is_key_down = function(key)
      if key == "section" then return true end
      return isDown(key)
    end
    assert(not invoke("SUPER + code:49", "", 49).ok, "A competing keysym wins on another layout")
  `), "harryxu.super-switcher press 1 none windows 1\nharryxu.super-switcher press 1 none windows 2")
})

test("a physical-key binding takes precedence on that key without blocking another key for the same symbol", () => {
  const bindings = [
    { key: "", keycode: 23, modmask: 64, submap: "", dispatcher: "__lua", arg: "90" },
    { key: "", keycode: 51, modmask: 64, submap: "other", submap_universal: "true" },
  ]
  assert.equal(lua(`
    ${bindingCommand("super", "alt", bindings)}
    local blocked = invoke("SUPER + TAB", "", 23)
    assert(blocked and blocked.ok == false, "The switcher must yield to the physical Tab shortcut")
    invoke("SUPER + TAB", "", 91)
    ${keys.submapCommand(true)}
    blocked = invoke("SUPER + grave", currentSubmap, 51)
    assert(blocked and blocked.ok == false, "A universal physical shortcut also applies inside the switcher")
    invoke("SUPER + grave", currentSubmap, 49)
  `, [133]), "harryxu.super-switcher press 1 133 apps 1\nharryxu.super-switcher press 1 133 windows 2")
})

test("a physical binding can occupy the same key under a different modifier mask", () => {
  const bindings = [
    { key: "", keycode: 23, modmask: 0, submap: "", dispatcher: "__lua", arg: "90" },
    { key: "", keycode: 51, modmask: 4, submap: "other", submap_universal: "true", ignore_mods: true },
  ]
  assert.equal(lua(`
    ${bindingCommand("super", "alt", bindings)}
    assert(invoke("SUPER + TAB", "", 23).ok == false, "Hyprland can omit the ignore_mods flag")
    assert(invoke("ALT + SHIFT + TAB", "", 23).ok == false)
    assert(invoke("SUPER + TAB", "", 91).ok == true)
    ${keys.submapCommand(true)}
    assert(invoke("SUPER + SHIFT + grave", currentSubmap, 51).ok == false)
    assert(invoke("SUPER + grave", currentSubmap, 49).ok == true)
    assert(invoke("SUPER + TAB", currentSubmap, 23).ok == true, "A default binding stays in its submap")
  `, [133]), "harryxu.super-switcher press 1 133 apps 1\nharryxu.super-switcher press 1 133 windows 2\nharryxu.super-switcher press 1 133 apps 3")
})

test("the batch report recovers Lua keycodes hidden in the JSON and leaves other physical keys usable", () => {
  const makeBinding = (arg) => ({ key: "", keycode: 0, modmask: 64, submap: "", catch_all: false, dispatcher: "__lua", arg })
  const bindings = [makeBinding("12"), makeBinding("13")]
  const text = ["code:10", "code:23"].map((key, index) => [
    "bindd", "\tmodmask: 64", "\tsubmap: ", `\tkey: SUPER + ${key}`, "\tkeycode: 0", "\tcatchall: false",
    "\tdescription: User shortcut", "\tdispatcher: __lua", `\targ: ${index + 12}`,
  ].join("\n")).join("\n\n")
  const report = keys.parseBindingSnapshot(JSON.stringify(bindings) + "\n\n\n" + text)
  assert.deepEqual(plain(report.map(binding => binding.keycode)), [10, 23])
  assert.equal(lua(`
    ${bindingCommand("super", "alt", report)}
    assert(invoke("SUPER + TAB", "", 23).ok == false)
    assert(invoke("SUPER + grave", "", 49).ok == true)
    ${bindingCommand("super", "alt", keys.parseBindingSnapshot(JSON.stringify(bindings) + "\n\n\ntruncated"))}
    assert(invoke("SUPER + grave", "", 49).ok == false, "An unidentified physical bind is treated as occupied")
    assert(invoke("ALT + TAB", "", 23).ok == false, "The missing flag can hide a conflict under another mask")
    ${keys.submapCommand(true)}
    assert(invoke("ALT + TAB", currentSubmap, 23).ok == true)
  `, [133]), "harryxu.super-switcher press 1 133 windows 1\nharryxu.super-switcher press 1 133 workspaces 2")
})

test("text flags distinguish exact masks from ignore_mods and preserve unrelated shortcuts", () => {
  const bindings = [
    { key: "", keycode: 23, modmask: 64, submap: "", catch_all: false },
    { key: "quoteleft", keycode: 0, modmask: 4, submap: "", catch_all: false },
  ]
  const text = [
    "bind\n\tflags: \n\tmodmask: 64\n\tsubmap: \n\tkey: SUPER + code:23\n\tkeycode: 23\n\tcatchall: false\n\tdescription: Tab",
    "bind\n\tflags: locked, ignore_mods\n\tmodmask: 4\n\tsubmap: \n\tkey: quoteleft\n\tkeycode: 0\n\tcatchall: false\n\tdescription: Grave",
  ].join("\n\n")
  const report = keys.parseBindingSnapshot(JSON.stringify(bindings) + "\n\n\n" + text)
  assert.deepEqual(plain(report.map(binding => binding.ignore_mods)), [false, true])
  assert.equal(lua(`
    ${bindingCommand("super", "alt", report)}
    assert(invoke("SUPER + TAB", "", 23).ok == false)
    assert(invoke("ALT + TAB", "", 23).ok == true)
    local global = _G.harryxu_super_switcher_bindings.global
    assert(not global["SUPER + grave / Window switcher next / keycode"])
    assert(not global["SUPER + SHIFT + grave / Window switcher prev / keycode"])
  `, [64]), "harryxu.super-switcher press 1 64 workspaces 1")
})

test("an in-place upgrade disables old callbacks and waits for a snapshot before handling physical keys", () => {
  const legacy = { key: "TAB", keycode: 0, modmask: 64, submap: "", dispatcher: "__lua", arg: "1" }
  assert.equal(lua(`
    local legacy = hl.bind("SUPER + TAB", function() error("Old unguarded callback") end)
    _G.harryxu_super_switcher_bindings = {global = {legacy}, submap = {}, submap_occupants = {}}
    ${keys.submapCommand(true)}
    assert(legacy:is_enabled() == false)
    assert(invoke("SUPER + TAB", currentSubmap, 23).ok == false)
    ${bindingCommand("super", "alt", [legacy])}
    assert(invoke("SUPER + TAB", "", 23).ok == true)
  `, [133]), "harryxu.super-switcher press 1 133 apps 1")
})
