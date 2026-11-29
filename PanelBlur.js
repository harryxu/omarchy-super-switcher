// DogeDock and Super Switcher ship the same setup so either plugin can register it.
var backdropNamespace = "harryxu-panel-blur-backdrop"

function setupCommand() {
  return `
    if not _G.harryxu_panel_blur_hooks then
      local backdrop = "${backdropNamespace}"
      local enabled = "decoration.blur.enabled"
      local mapped = {}
      local previousBlur
      -- Hyprland draws higher orders first, below the interactive panel.
      hl.layer_rule({ match = { namespace = "^" .. backdrop .. "$" },
        order = 1, no_anim = true, animation = "none" })

      -- Match Omarchy's Glassy preset when temporarily enabling global blur.
      local glass = {
        [enabled] = true,
        ["decoration.blur.size"] = 4,
        ["decoration.blur.passes"] = 2,
        ["decoration.blur.new_optimizations"] = true,
        ["decoration.blur.xray"] = false,
        ["decoration.blur.contrast"] = 1.0,
        ["decoration.blur.brightness"] = 0.75,
        ["decoration.blur.noise"] = 0.01,
        ["decoration.blur.vibrancy"] = 0.35,
        ["decoration.blur.vibrancy_darkness"] = 0.35,
      }

      local function opened(layer)
        if layer.namespace ~= backdrop then return end
        mapped[layer.address] = true
        if previousBlur or hl.get_config(enabled) ~= false then return end

        previousBlur = {}
        for option in pairs(glass) do previousBlur[option] = hl.get_config(option) end
        hl.config(glass)
      end

      local function closed(layer)
        if layer.namespace ~= backdrop then return end
        mapped[layer.address] = nil
        if previousBlur and not next(mapped) then
          hl.config(previousBlur)
          previousBlur = nil
        end
      end

      -- Hyprland also closes the layers when a Shell client exits unexpectedly.
      _G.harryxu_panel_blur_hooks = {
        hl.on("layer.opened", opened), hl.on("layer.closed", closed),
      }
      -- A config reload resets Lua while Wayland surfaces can remain mapped.
      for _, layer in ipairs(hl.get_layers({ namespace = backdrop })) do
        if layer.mapped then opened(layer) end
      end
    end
  `
}

if (typeof module !== "undefined") module.exports = { backdropNamespace, setupCommand }
