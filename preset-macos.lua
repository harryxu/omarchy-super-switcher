local function bindPreset(chord, description, direction, mode)
  hl.unbind(chord)

  local function bind()
    hl.bind(chord, function()
      local state = _G.harryxu_super_switcher_bindings
      local shortcut = _G.harryxu_super_switcher_shortcut
      if not state or not state.owner or not shortcut or not shortcut.press then
        return { ok = false }
      end
      shortcut.press(direction, mode, false)
      return { ok = true }
    end, { auto_consuming = true, description = description .. " (macOS preset)" })
  end

  bind()
  hl.define_submap("harryxu-super-switcher", bind)
end

bindPreset("SUPER + TAB", "App switcher next", 1, "apps")
bindPreset("SUPER + SHIFT + TAB", "App switcher prev", -1, "apps")
bindPreset("ALT + TAB", "Workspace switcher next", 1, "workspaces")
bindPreset("ALT + SHIFT + TAB", "Workspace switcher prev", -1, "workspaces")
