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

On Omarchy hosts with managed default shortcuts, enabling the plugin takes
over the stock `Super + Tab`, `` Super + ` ``, and `Alt + Tab` actions and their
Shift variants. The stock actions resume when the plugin is disabled or the
shell exits. User-defined bindings keep priority, including bindings declared
with `code:` or made active in every submap.

Omarchy hosts without managed default shortcuts register the switcher keys
when those keys are free. To use an occupied key on those hosts, free it in
your Hyprland configuration and reload Hyprland.

Hyprland 0.56 omits `ignore_mods` from its binding report. On that version, a
binding on the same key can take priority across modifier combinations.

Run `hyprctl reload` after upgrading from v0.7.3 or earlier to clear the old
switcher bindings and restore bindings from your configuration.

## Keyboard and mouse

| Shortcut | Action |
| --- | --- |
| `Super + Tab` | Next app |
| `Super + Shift + Tab` | Previous app |
| `` Super + ` `` | Next window of the focused app |
| `` Super + Shift + ` `` | Previous window of the focused app |
| Hold `A` with `Super + Tab` or `Super + Shift + Tab` | Show only apps with windows on the current workspace |
| `Alt/Option + Tab` | Next workspace |
| `Alt/Option + Shift + Tab` | Previous workspace |
| `Left`/`Right` or hover | Move the selection |
| `Enter` or click | Activate the selection |
| `Escape` | Cancel |
| `Q` in the app switcher | Ask windows with the selected app's reported ID or class to close across workspaces |

Keep Super or Alt/Option held after pressing the shortcut to browse. Release the
modifier to activate your selection. A quick tap switches without opening the panel.

Hold the full shortcut to advance automatically to the last entry. Holding the
Shift variant moves back to the first entry. Releasing Tab or the grave key stops
automatic movement so you can continue browsing with the modifier held.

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

Apps and windows use `Super` by default, and workspaces use `Alt/Option`.
You can swap the two base modifiers while keeping `Tab`, `` ` ``, `Shift`, and
`A` unchanged:

```bash
omarchy-shell harryxu.super-switcher shortcutModifiers
omarchy-shell harryxu.super-switcher setShortcutModifiers alt super
omarchy-shell harryxu.super-switcher setShortcutModifiers super alt
```

## Removal

```bash
omarchy plugin remove harryxu.super-switcher --yes
hyprctl reload
```

Reloading Hyprland restores the bindings from your configuration.

## Acknowledgments

This project was originally based on and adapted from [ifubaraboye/omarchy-dock](https://github.com/ifubaraboye/omarchy-dock).

## License

[MIT](LICENSE)
