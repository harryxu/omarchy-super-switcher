# Register only available shortcuts by default

Standard enablement registers the switcher's **default shortcuts** where they
are available. The optional **macOS preset** produces user-managed configuration. This
keeps the switcher usable after standard installation while giving existing
bindings priority. Hyprland 0.56 can remove a chord across submaps, and its
binding report can omit the information needed to distinguish defaults from
custom bindings. [Glossary](../../GLOSSARY.md#shortcuts) · [Marketplace review](https://github.com/omacom/omarchy-plugin-marketplace/issues/16411#issuecomment-7429797116)

## Default shortcuts

| Mode | Forward | Reverse | Status |
| --- | --- | --- | --- |
| App switcher | `Alt+1` | `Alt+Shift+1` | Decided. Use `1` on the main number row. |
| Focused app's window switcher | `Alt+grave` | `Alt+Shift+grave` | On a US keyboard, `grave` is the key above `Tab`. |
| Workspace switcher | `Ctrl+Alt+→` | `Ctrl+Alt+←` | Decided. Right goes to the next workspace. Left goes to the previous workspace. |

Choose app and window defaults that can be reached with the left hand on a
standard keyboard without a function key. Omarchy 4.5.0 leaves the app and
workspace switcher defaults free as global shortcuts. Tmux and Ghostty use
`Alt+1` within the focused application. Ghostty also uses `Ctrl+Alt+←` and
`Ctrl+Alt+→` to move between splits. The switcher's global bindings take
priority over these application shortcuts when active.
[Omarchy 4.5.0 default bindings](https://github.com/omacom/omarchy/tree/v4.5.0/default/hypr/bindings) · [Tmux hotkeys](https://omarchy.org/manual/hotkeys/#windows) · [Ghostty hotkeys](https://omarchy.org/manual/hotkeys/#ghostty-terminal)

## Registration and lifecycle

- Check the live compositor bindings before registering each direction. Check
  key symbols, physical keycodes, and bindings that may ignore modifiers or
  apply across submaps. For the main-row `1`, check conflicts reported by
  symbol as well as by physical keycode `10`.
- Skip an occupied chord or one the report cannot establish is free. A blocked
  direction leaves the other direction available if it passes its own check.
- Retain and enable or disable only the plugin's own binding handles. Recheck
  availability after a compositor reload. Disable the plugin's handles on
  teardown.
- Confirm the binding report captured in the registration batch before accepting
  that scan. Each default shortcut press checks a fresh report asynchronously.
  If the report changed, skip that press and refresh the switcher's bindings.
- Keep quick taps, modifier-release activation, and the app switcher's `A`
  workspace filter. Standard enablement registers all three modes when the
  compositor report can establish that the default chords are available.
  With stock Omarchy 4.5.0 and Hyprland 0.56, stock bindings on the same keys
  with other modifier masks can block these defaults. The plugin treats the
  missing `ignore_mods` flags as unknown. [Marketplace installation guidance](https://github.com/omacom/omarchy-plugin-marketplace/blob/main/AGENTS.md#catalog-and-submission-safety)

## macOS preset command

The terminal command uses the existing switcher IPC target.

```sh
omarchy-shell harryxu.super-switcher macosShortcutConfig
```

The command is read-only. It prints a usage comment and one Lua line for the
user to paste at the end of `~/.config/hypr/bindings.lua`. The Lua line loads
`preset-macos.lua` from the installed plugin directory, using `XDG_CONFIG_HOME`
when set.

| Mode | Forward | Reverse |
| --- | --- | --- |
| App switcher | `Super+Tab` | `Super+Shift+Tab` |
| Focused app's window switcher | `Super+grave` | `Super+Shift+grave` |
| Workspace switcher | `Alt+Tab` | `Alt+Shift+Tab` |

While the macOS preset is loaded, the plugin skips automatic shortcut
registration and disables any previously registered automatic switcher handles
in both the global scope and the switcher submap. Hyprland reload restores
automatic registration when the preset is removed.

The preset file removes matching Omarchy bindings before adding the preset.
The window shortcuts use `code:49` to match Omarchy's Quake console bindings.
Hyprland also removes identical declarations in other submaps.
Physical keycodes and alternate spellings require a separate manual adjustment.
The user applies or undoes the preset by adding or removing the line and
reloading Hyprland. Plugin updates also update the referenced preset file, so
the user removes the line before uninstalling the plugin.
[Omarchy custom bindings](https://omarchy.org/manual/hotkeys/#how-hotkeys-are-laid-out)

## Shortcut modifier commands

Keep `omarchy-shell harryxu.super-switcher shortcutModifiers` as the read-only
query for the switcher's configured modifiers. The existing
`setShortcutModifiers` method applies user-requested modifier changes through
the same availability checks and plugin-owned handles as default registration.
Preserve the stored base modifiers for app and window shortcuts and for
workspace shortcuts. Workspace chords always include Ctrl. A fresh install
reports `alt ctrl+alt`.

If Marketplace review requires modifier changes to be user-managed, keep the
command entry point and have `setShortcutModifiers` print the corresponding
Lua configuration for the user to apply. In this mode the command only reads
bindings and produces terminal output. Use the same conflict annotations as
the macOS preset. Keep `shortcutModifiers` available for queries in either mode.
