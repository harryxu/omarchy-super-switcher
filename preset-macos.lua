local presetBindings = {}

local function bindPreset(chord, description, direction, mode)
  hl.unbind(chord)

  local function bind()
    return hl.bind(chord, function()
      local state = _G.harryxu_super_switcher_bindings
      local shortcut = _G.harryxu_super_switcher_shortcut
      if not state or not state.owner or not shortcut or not shortcut.press then
        return { ok = false }
      end
      shortcut.press(direction, mode, false)
      return { ok = true }
    end, { auto_consuming = true, description = description .. " (macOS preset)" })
  end

  table.insert(presetBindings, bind())
  hl.define_submap("harryxu-super-switcher", bind)
end

bindPreset("SUPER + TAB", "App switcher next", 1, "apps")
bindPreset("SUPER + SHIFT + TAB", "App switcher prev", -1, "apps")
bindPreset("SUPER + code:49", "Window switcher next", 1, "windows")
bindPreset("SUPER + SHIFT + code:49", "Window switcher prev", -1, "windows")
bindPreset("ALT + TAB", "Workspace switcher next", 1, "workspaces")
bindPreset("ALT + SHIFT + TAB", "Workspace switcher prev", -1, "workspaces")

_G.harryxu_super_switcher_macos_bindings = presetBindings
