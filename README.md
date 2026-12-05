# Omarchy Super Switcher

A macOS-style app, window, and workspace switcher for Omarchy.

https://github.com/user-attachments/assets/e7e3ffde-b8e6-4135-ad40-71d9cadf977b

## Installation

Requires Omarchy with the Quickshell-based Omarchy shell and Hyprland 0.56 or
later with its Lua configuration API. The plugin uses `omarchy-shell`, `hyprctl`,
and the `timeout` command from GNU coreutils.

```bash
omarchy plugin add https://github.com/harryxu/omarchy-super-switcher.git --enable
```

Enabling the plugin registers each available default shortcut at runtime.
Existing bindings take priority, including when Hyprland's report leaves an
overlap uncertain. The plugin manages its own bindings through their handles.

Hyprland 0.56 omits `ignore_mods` from its binding report. Existing bindings
on the same key with different modifiers can therefore block the defaults.
On stock Omarchy 4.5.0 with Hyprland 0.56, this affects the `1`, grave, and
arrow shortcuts. Use a Hyprland version that reports modifier flags, or
configure switcher shortcuts in your Hyprland configuration.

If an earlier version replaced any Omarchy shortcuts, run `hyprctl reload`
once after upgrading to restore bindings from your configuration.

## Keyboard and mouse

| Shortcut | Action |
| --- | --- |
| `Alt + 1` | Next app |
| `Alt + Shift + 1` | Previous app |
| `` Alt + ` `` | Next window of the focused app |
| `` Alt + Shift + ` `` | Previous window of the focused app |
| Hold `A` with `Alt + 1` or `Alt + Shift + 1` | Show only apps with windows on the current workspace |
| `Ctrl + Alt + →` | Next workspace |
| `Ctrl + Alt + ←` | Previous workspace |
| `Left`/`Right` or hover | Move the selection |
| `Enter` or click | Activate the selection |
| `Escape` | Cancel |
| `Q` in the app switcher | Ask windows with the selected app's reported ID or class to close across workspaces |

The app shortcut uses `1` on the main number row. When the switcher's global
shortcuts are active, `Alt + 1` takes priority over tab or window navigation in
Ghostty and Tmux, and `Ctrl + Alt + ←/→` takes priority over Ghostty split navigation.
The default workspace shortcuts leave `Alt + ←/→` available for navigation in browsers and other apps.

Keep Alt/Option held after pressing a shortcut to browse. Release Alt to
activate your selection. If you change the base modifier to Super, hold and
release Super instead. A quick tap switches without opening the panel.

Hold the full shortcut to repeat the selection in that direction. Release the
trigger key to stop repeating while keeping the switcher open. Releasing Ctrl
also stops repeating for the workspace arrow shortcuts.

You can also hold `A` after the app switcher opens. Keep it held to switch to a
window on the current workspace. Release `A` to see all apps again.

Apps identified only by a window title can still be selected. `Q` is available
when the selected window reports an app ID or window class. If `Q` brings up a
save dialog, the switcher closes and focuses it.

## Screenshots

### Application switcher

![Application switcher with native app icons and the selected app's name](assets/screenshots/app-switcher.png)

### Workspace switcher

![Workspace switcher showing Browse, Code, and Files in a demo session](assets/screenshots/workspace-switcher.png)

## Customization

### Background style

| Mode | Behavior |
| --- | --- |
| `system` (default) | Use a frosted background when both Omarchy animations and Hyprland blur are enabled. Otherwise use a translucent background. |
| `blur` | Use a frosted background when Hyprland blur is enabled, even with animations off. Otherwise use a translucent background. |
| `translucent` | Always use a translucent background. |

The switcher only reads Hyprland's blur settings when it opens. The saved mode
applies to the app, window, and workspace switchers. After upgrading from a
version that temporarily enabled blur, reload Hyprland with `hyprctl reload`
to clear the previous switcher's callbacks.

```bash
omarchy-shell harryxu.super-switcher backgroundMode
omarchy-shell harryxu.super-switcher setBackgroundMode blur
omarchy-shell harryxu.super-switcher setBackgroundMode translucent
omarchy-shell harryxu.super-switcher setBackgroundMode system
```

#### Known issue with frosted corners

Frosted backgrounds can show stair-stepping around the panel's rounded corners,
especially at fractional display scales. By default, the switcher uses a thicker,
antialiased outline to cover the edge of Hyprland's blur region and make the
corners look smoother. Smoothing the blur boundary itself remains open.

### Panel outline width

Set the outer outline width for all three switchers to an integer from `0` to
`6` logical pixels. `0` hides the outline. The default is `2` for frosted panels
with rounded corners and `1` otherwise.

```bash
omarchy-shell harryxu.super-switcher borderWidth
omarchy-shell harryxu.super-switcher setBorderWidth 3
```

Remove `${XDG_CONFIG_HOME:-$HOME/.config}/omarchy/super-switcher-border-width`
to restore the default.

### Workspace preview settings

Previews show still images by default. Live previews update as you browse.
Changes apply the next time you open the workspace switcher.

```bash
omarchy-shell harryxu.super-switcher workspacePreviewMode
omarchy-shell harryxu.super-switcher setWorkspacePreviewMode live
omarchy-shell harryxu.super-switcher setWorkspacePreviewMode static
```

### Shortcut modifier settings

The first value controls app and window shortcuts. The second controls the
workspace base modifier, which is combined with `Ctrl`. A new installation
reports `alt ctrl+alt`. The setter accepts `alt` or `super` for each value and
checks every resulting shortcut for conflicts. Existing saved preferences
retain their base modifiers on the new trigger keys.

```bash
omarchy-shell harryxu.super-switcher shortcutModifiers
omarchy-shell harryxu.super-switcher setShortcutModifiers alt super
omarchy-shell harryxu.super-switcher setShortcutModifiers alt alt
```

### Optional macOS shortcuts

```bash
omarchy-shell harryxu.super-switcher macosShortcutConfig
```

The command prints a usage comment and one Lua line that loads the installed
[macOS preset](preset-macos.lua). Paste both lines at the end of
`~/.config/hypr/bindings.lua` and run `hyprctl reload`.
If you previously pasted the inline version of the preset, replace that block
with both lines. The preset binds `Super + Tab` and `Super + Shift + Tab` to app
switching, and `Alt + Tab` and `Alt + Shift + Tab` to workspace switching.

The preset removes the four matching Omarchy bindings, including identical
declarations in other submaps. If you declared one of these shortcuts with a
different spelling or a physical keycode, adjust that declaration yourself.
To restore the previous bindings, remove the preset line and reload Hyprland.

## Removal

```bash
omarchy plugin remove harryxu.super-switcher --yes
```

If you enabled the macOS preset, remove its line from your Hyprland
configuration and reload Hyprland before uninstalling the plugin.

## Acknowledgments

This project was originally based on and adapted from [ifubaraboye/omarchy-dock](https://github.com/ifubaraboye/omarchy-dock).

## License

[MIT](LICENSE)
