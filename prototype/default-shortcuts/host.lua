-- Throwaway Omarchy host prototype for the six stock switcher chords.
local specs = dofile(assert(os.getenv("SWITCHER_PROTOTYPE_ACTIONS")))
local originals = {}
local replacements = {}
local active = false
local watchdog

local function setActive(nextActive)
  if nextActive == active then return end
  for _, handle in ipairs(replacements) do
    handle:set_enabled(nextActive)
  end
  for _, group in pairs(originals) do
    for _, handle in ipairs(group) do
      handle:set_enabled(not nextActive)
    end
  end
  active = nextActive
  if not nextActive and hl.get_current_submap() == "harryxu-super-switcher" then
    hl.dispatch(hl.dsp.submap("reset"))
  end
end

-- The isolated config loads exactly one stock Omarchy binding file here.
-- Retain only handles returned while that file defines an explicit slot.
local bind = o.bind
for _, spec in ipairs(specs) do
  originals[spec.key] = {}
end
o.bind = function(keys, description, action, options)
  local handle = bind(keys, description, action, options)
  local group = originals[keys:upper()]
  if group then table.insert(group, handle) end
  return handle
end
dofile(assert(os.getenv("SWITCHER_PROTOTYPE_TILING")))
o.bind = bind

for _, spec in ipairs(specs) do
  assert(#originals[spec.key] == spec.originalCount, "unexpected Omarchy defaults for " .. spec.key)
  local handle = hl.bind(spec.key, spec.action, { description = spec.description })
  handle:set_enabled(false)
  table.insert(replacements, handle)
end

local function expire()
  watchdog:set_enabled(false)
  setActive(false)
end

_G.omarchy_default_shortcut_prototype = {
  refresh = function(ready)
    if not ready then
      if watchdog then expire() end
      return
    end
    setActive(true)
    if watchdog then
      watchdog:set_timeout(1800)
      watchdog:set_enabled(true)
    else
      watchdog = hl.timer(expire, { timeout = 1800, type = "repeat" })
    end
  end,
  status = function()
    local status = {}
    for index, spec in ipairs(specs) do
      local originalCount = 0
      for _, handle in ipairs(originals[spec.key]) do
        if handle:is_enabled() then originalCount = originalCount + 1 end
      end
      table.insert(status, spec.key .. ":" .. originalCount .. ":" .. tostring(replacements[index]:is_enabled()))
    end
    return table.concat(status, "|")
  end
}
