# Changelog

## Unreleased

- Add `Super+grave` and `Super+Shift+grave` to the macOS preset to cycle the
  focused app's windows.
- When the macOS preset is loaded, use its shortcuts in place of the plugin's
  automatic app, window, and workspace shortcuts.

## v0.8.1

- Confirm the binding report at registration before accepting shortcut presses.
- Recheck Hyprland bindings before acting on a default shortcut. If the binding
  report has changed, skip that press and refresh the switcher's bindings.

## v0.8.0

- Use `Alt+1` for app switching, `Alt+grave` for window switching, and
  `Ctrl+Alt+Left/Right` for workspace switching when those shortcuts are free.
- Preserve existing shortcuts during automatic registration and modifier changes.
- Add an optional macOS preset with `Super+Tab` for apps and `Alt+Tab` for
  workspaces. `macosShortcutConfig` prints the line that loads the preset.
- Recognize the plugin's own bindings in Hyprland 0.57 reports and normalize
  the reported key names used to check for conflicts.

## v0.7.7

### Changed

- Automatically take over recognized stock Omarchy switcher shortcuts when
  the binding report shows no competing custom or submap binding.
- Restore configured bindings by reloading Hyprland when a takeover is
  released on disable or after a modifier change.

### Fixed

- Give custom physical-key bindings that ignore modifiers priority. Treat
  unreported modifier flags conservatively when checking for conflicts.

## v0.7.6

### Fixed

- Give existing shortcuts that ignore modifiers priority. When Hyprland omits
  binding flags, treat other bindings on the same key as possible conflicts
  across modifier combinations.

## v0.7.5

### Fixed

- Give shortcuts bound by physical keycode priority when they use the same
  key and modifiers as a switcher shortcut.

## v0.7.4

### Fixed

- Preserve existing Hyprland shortcuts during switcher setup and modifier
  changes. The switcher skips occupied shortcuts and updates only its own
  bindings.

## v0.7.3

### Fixed

- Limit `Q` in the app switcher to windows with a matching reported app ID
  or window class, so title matches cannot close unrelated windows.

## v0.7.2

### Added

- Document how to rebuild the bundled rounded-icon shader from source and verify
  it byte for byte. [Build and checksum record](https://github.com/harryxu/omarchy-super-switcher/blob/v0.7.2/docs/rounded-icon-shader.md)

## v0.7.1

### Changed

- Round app icon artwork in the switcher.

### Fixed

- Keep selected app names within the icon row, centered under their icons
  where space allows.
- Keep Hyprland's global blur settings read-only. Explicit Blur uses a frosted
  background when Hyprland blur is enabled and falls back to a translucent
  background when it is disabled. Reload Hyprland after upgrading to clear
  the previous switcher's callbacks.

## v0.7.0

### Added

- Configure the switcher background with `setBackgroundMode system|blur|translucent`.
- Set the switcher panel's outline width from 0 to 6 logical pixels with `setBorderWidth`.

### Changed

- Follow the current compositor blur and animation settings by default. Only
  explicit blur temporarily enables compositor blur when it is off.

## v0.6.1

### Fixed

- Apply switcher blur with any menu bar background when Omarchy animations are
  enabled.

## v0.6.0

### Added

- Show a frosted switcher background with antialiased corners when Omarchy
  animations are enabled.

### Changed

- Increase the panel's background opacity when Omarchy animations are disabled.

### Fixed

- Smooth the frosted switcher's rounded corners on light themes at fractional
  display scales.
- Open the switcher faster on a held shortcut by delivering key events directly
  from Hyprland and preparing the blur layer while keyboard input is set up.
- Show the app row and selection together on Super+Tab. The blur now waits for
  the foreground frame so it no longer flashes in the upper-left corner.

## v0.5.1

### Added

- Swap the Super and Alt/Option modifiers for app, window, and workspace
  switching with the `setShortcutModifiers` command.

### Fixed

- Recognize Wayland apps without a window class by matching their titles to
  installed desktop entries.
- Keep windows out of app and window switching until they are mapped.
- Size the switcher overlay to the card so it no longer covers the full screen.

## v0.5.0

### Changed

- Use Omarchy's shell socket for shortcut events on Omarchy 4.5 and later,
  with native Quickshell IPC support on earlier Quattro releases.

### Fixed

- Keep rapid app and window switches moving through the list even when
  Hyprland reports focus after the next tap.
- Restore the app switcher's most-recently-used order after a shell restart.
- Activate the selection when the modifier is released while the overlay is
  taking keyboard focus. Keep the current-workspace app filter in sync with
  the A key over the shell socket.
- Wait for the first window or workspace preview frames before showing the
  overlay, with a short timeout if a capture stalls.
- Keep app icons at a stable size when the switcher first appears or reopens.

## v0.4.0

### Added

- Hold the full app, window, or workspace shortcut to cycle automatically to
  the last entry. The Shift variant cycles to the first entry. Releasing Tab or
  the grave key stops automatic cycling while the modifier stays held.

### Fixed

- Resolve installed application icons even when the configured system icon theme
  is missing. Empty icon sources now display the bundled default artwork.

## v0.3.1

### Fixed

- Prevented stalled Hyprland IPC from accumulating helper processes. Modifier
  checks coalesce repeated input, and app and workspace IPC calls use a bounded
  queue. A deadline stops unresponsive requests.

## v0.3.0

### Added

- Press `` Super + ` `` to cycle through the focused app's windows across
  workspaces, or hold Shift to cycle in reverse. Quick taps follow a stable
  order so you can reach every window.
- Hold Super to see still previews when the app has at least two windows.
  The panel shows the app's icon and name above the previews and the selected
  window's title below its thumbnail. Release Super to focus the selected window.

### Changed

- Reworked the marketplace preview so both the app and workspace switchers fit
  in list thumbnails.
- Documented the window switcher shortcuts and refreshed the README demo video.

### Maintenance

- Extended tests to cover window filtering, cycle order, and shortcut registration.
- Added the local `AGENTS.md` file to `.gitignore`.

Commit range `7756f4d..fb75540`.
