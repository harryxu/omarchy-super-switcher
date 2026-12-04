# Omarchy default shortcut takeover prototype

This throwaway prototype checks whether enabling Super Switcher can take over six
stock chords and return them to Omarchy when the plugin goes away. The runner
opens a temporary nested Wayland session and exercises the actual switcher panel
and Omarchy Shell. It stages a copy of the plugin and calls the standard
`omarchy plugin enable` and `omarchy plugin disable` commands in that session.

Run from the worktree root in an active Omarchy Wayland session. The runner uses
the Omarchy installation in `/usr/share/omarchy`, Hyprland's Lua API, Quickshell,
Node, Python, `wtype`, `foot`, and `dbus-run-session`.

```bash
python prototype/default-shortcuts/run.py
```

The host keeps the handles for the eight stock actions registered in Omarchy's
tiling bindings. It enables six switcher replacements while the panel is loaded
and enabled with its default modifiers. A 350 ms refresh keeps the takeovers
active across compositor reloads. The watchdog restores the defaults within
1.8 seconds after the last refresh if the shell exits. A normal disable restores
them on the next refresh. The plugin's internal submap still uses its existing
implementation.

The runner checks all six directions with virtual keypresses, watches real app,
window, and workspace changes, checks a same-chord binding in another submap,
and verifies disable, removal, reload, and forced shell exit. It stages only the
stock tiling configuration and uses fixed declarations for Super Switcher.
Handling arbitrary user bindings in the global submap and exposing an installed
plugin manifest API are outside the prototype's scope.

The checks passed with Omarchy 4.5.0-3 and Hyprland 0.56.2.

Pass an Omarchy checkout that implements managed default shortcuts to verify
the production integration with the same nested session. This mode loads the
host's stock bindings and leaves the staged plugin code intact. It also checks
an existing physical binding that ignores modifiers.

```bash
python prototype/default-shortcuts/run.py --host-source /path/to/omarchy
```
