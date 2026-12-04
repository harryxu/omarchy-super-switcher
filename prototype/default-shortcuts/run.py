#!/usr/bin/env python3
"""Run the throwaway host prototype in a private, nested Omarchy session."""

import json
import os
from pathlib import Path
import resource
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
PLUGIN = HERE.parents[1]
OMARCHY = Path("/usr/share/omarchy")
PLUGIN_ID = "harryxu.super-switcher"
IDLE = [1, 1, 1, 1, 2, 2]
CHORDS = [
    (["logo"], "Tab", "1", "apps"),
    (["logo", "shift"], "Tab", "-1", "apps"),
    (["logo"], "grave", "1", "windows"),
    (["logo", "shift"], "grave", "-1", "windows"),
    (["alt"], "Tab", "1", "workspaces"),
    (["alt", "shift"], "Tab", "-1", "workspaces"),
]


def until(description, check, timeout=8):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        result = check()
        if result:
            return result
        time.sleep(0.08)
    raise RuntimeError(f"Timed out waiting for {description}")


def stage(base, env):
    host = base / "omarchy"
    shell = host / "shell"
    shutil.copytree(OMARCHY / "shell", shell)
    for name in ("config", "default", "bin", "themes", "version"):
        (host / name).symlink_to(OMARCHY / name)
    for qml in shell.rglob("*.qml"):
        source = qml.read_text()
        isolated = source.replace('Quickshell.env("HOME")',
                                  'Quickshell.env("SWITCHER_PROTOTYPE_HOME")')
        if qml == shell / "shell.qml":
            isolated = isolated.replace("  id: shell\n", "  id: shell\n\n" +
                                        (HERE / "lease.qml.inc").read_text(), 1)
        if isolated != source:
            qml.write_text(isolated)

    config_home = Path(env["XDG_CONFIG_HOME"]) / "omarchy"
    installed = config_home / "plugins" / PLUGIN_ID
    installed.mkdir(parents=True)
    for file in PLUGIN.iterdir():
        if file.suffix in (".qml", ".js", ".qsb", ".md", ".json", ".frag") or file.name == "LICENSE":
            shutil.copy2(file, installed / file.name)
    shutil.copytree(PLUGIN / "assets", installed / "assets")
    # The host owns the global default chords while the plugin still owns its internal submap.
    keys = installed / "SwitcherKeys.js"
    source = keys.read_text()
    anchor = "local function configure(scope, occupants)\n"
    assert source.count(anchor) == 1, "prototype patch no longer matches SwitcherKeys.js"
    keys.write_text(source.replace(anchor, anchor +
        '      if scope == "global" and _G.omarchy_default_shortcut_prototype'
        ' and "${appKey}:${workspaceKey}" == "super:alt" then return end\n'))
    builtin_ids = [json.loads(p.read_text())["id"] for p in
                   (shell / "plugins").glob("*/manifest.json")]
    (config_home / "shell.json").write_text(json.dumps({
        "version": 1, "plugins": [], "disabledPlugins": builtin_ids,
        "bar": {"layout": {part: [] for part in
                           ("left", "centerBegin", "center", "centerEnd", "right", "tray")}}
    }))

    actual_helpers = OMARCHY / "default/hypr/helpers.lua"
    helpers = base / "helpers.lua"
    source = actual_helpers.read_text()
    anchor = "  hl.bind(keys, dispatcher, opts)"
    assert source.count(anchor) == 1, "prototype patch no longer matches Omarchy's o.bind"
    helpers.write_text(source.replace(anchor, "  return hl.bind(keys, dispatcher, opts)"))
    actions = base / "actions.lua"
    with actions.open("w") as stream:
        subprocess.run(["node", HERE / "actions.cjs", PLUGIN / "SwitcherKeys.js"],
                       check=True, stdout=stream)
    env.update(OMARCHY_PATH=str(host),
               PATH=f"{host / 'bin'}:{env['PATH']}",
               SWITCHER_PROTOTYPE_ACTIONS=str(actions),
               SWITCHER_PROTOTYPE_TILING=str(OMARCHY / "default/hypr/bindings/tiling.lua"))
    config = base / "hyprland.lua"
    config.write_text(f"""
package.path = "{OMARCHY}/?.lua;" .. package.path
dofile("{helpers}")
o.workspaces = require("default.hypr.monitor-workspaces")
hl.monitor({{ output = "", mode = "preferred", position = "auto", scale = 1 }})
hl.config({{ xwayland = {{ enabled = false }}, animations = {{ enabled = false }},
  input = {{ resolve_binds_by_sym = true }},
  misc = {{ disable_hyprland_logo = true, disable_splash_rendering = true }} }})
hl.workspace_rule({{ workspace = "1", persistent = true }})
hl.workspace_rule({{ workspace = "2", persistent = true }})
dofile("{HERE / 'host.lua'}")
hl.define_submap("prototype-other", function()
  hl.bind("ALT + TAB", function()
    hl.dispatch(hl.dsp.event("prototype unrelated submap"))
  end)
end)
""")
    return shell, config, installed


def stop(process):
    if process.poll() is None:
        os.killpg(process.pid, signal.SIGTERM)
        try:
            process.wait(timeout=2)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait(timeout=2)


def validate(base, env):
    shell, config, installed = stage(base, env)
    runtime = Path(env["XDG_RUNTIME_DIR"])
    processes = []

    def spawn(name, command):
        with (base / f"{name}.log").open("w") as log:
            process = subprocess.Popen(command, env=env, stdout=log, stderr=subprocess.STDOUT,
                                       start_new_session=True)
        processes.append(process)
        return process

    def cmd(*command, check=True):
        result = subprocess.run(command, env=env, check=check, capture_output=True,
                                text=True, timeout=6)
        return result.stdout.strip()

    def lua(command, check=True):
        return cmd("hyprctl", "repl", command, check=check).strip('"')

    def expect(enabled, description):
        counts = [0] * len(CHORDS) if enabled else IDLE
        expected = list(zip(counts, [str(enabled).lower()] * len(CHORDS)))

        def match():
            status = lua("return _G.omarchy_default_shortcut_prototype.status()", check=False)
            actual = []
            for row in status.split("|"):
                parts = row.rsplit(":", 2)
                if len(parts) != 3 or not parts[1].isdigit():
                    return False
                actual.append((int(parts[1]), parts[2]))
            return actual == expected

        until(description, match)
        print(f"PASS {description}", flush=True)

    def key(*modifiers_and_key):
        *modifiers, name = modifiers_and_key
        press = [arg for mod in modifiers for arg in ("-M", mod)]
        release = [arg for mod in reversed(modifiers) for arg in ("-m", mod)]
        cmd("wtype", *press, "-k", name, *release)

    def workspace():
        return json.loads(cmd("hyprctl", "-j", "activeworkspace"))["id"]

    def focus_workspace(number):
        cmd("hyprctl", "dispatch", f'hl.dsp.focus({{ workspace = "{number}" }})')

    def focused():
        return json.loads(cmd("hyprctl", "-j", "activewindow"))

    def reach_other_workspace(*chord):
        focus_workspace(1)
        key(*chord)
        until("shortcut switches from workspace 1 to 2", lambda: workspace() == 2, timeout=3)

    try:
        compositor = spawn("hyprland", ["Hyprland", "--config", config])
        sockets = until("private Hyprland IPC socket",
                        lambda: list(runtime.glob("hypr/*/.socket.sock")))
        signature = sockets[0].parent.name
        event_path = sockets[0].parent / ".socket2.sock"
        env["HYPRLAND_INSTANCE_SIGNATURE"] = signature
        env["WAYLAND_DISPLAY"] = until("private Wayland socket", lambda: next(
            (p.name for p in runtime.glob("wayland-*") if p.is_socket()), None))
        assert compositor.poll() is None, "The nested compositor stopped"
        assert not cmd("hyprctl", "configerrors"), "The nested compositor has config errors"
        expect(False, "all eight stock actions are enabled with the plugin disabled")
        reach_other_workspace("logo", "Tab")
        print("PASS stock Super+Tab switches workspace before enabling the plugin", flush=True)

        focus_workspace(1)
        for app, title in (("example-a", "A1"), ("example-a", "A2"), ("example-b", "B")):
            spawn(title, ["foot", "--app-id", app, "--title", title, "sleep", "60"])
        titles = {"A1", "A2", "B"}

        def test_clients():
            clients = {window["title"]: window for window in
                       json.loads(cmd("hyprctl", "-j", "clients")) if window["title"] in titles}
            return clients if clients.keys() == titles else None

        clients = until("three test windows in private Hyprland", test_clients)

        def focus(title):
            address = clients[title]["address"]
            cmd("hyprctl", "dispatch", f'hl.dsp.focus({{ window = "address:{address}" }})')
            until(f"{title} to be focused", lambda: focused().get("title") == title, timeout=3)

        panel_host = spawn("shell", ["qs", "-n", "-p", shell])
        until("Omarchy Shell IPC", lambda: "ok" in cmd("omarchy-shell", "shell",
                                                       "ping", check=False))
        cmd("omarchy", "plugin", "enable", PLUGIN_ID)
        expect(True, "omarchy plugin enable assigns all six chords to the switcher")

        with socket.socket(socket.AF_UNIX) as events:
            events.connect(str(event_path))
            events.settimeout(0.35)

            def presses():
                payload = b""
                try:
                    while True:
                        payload += events.recv(8192)
                except TimeoutError:
                    pass
                return payload.decode().splitlines()

            for modifiers, name, direction, mode in CHORDS:
                key(*modifiers, name)
                received = presses()
                triggered = [event for event in received
                             if event.startswith(f"custom>>{PLUGIN_ID} press ")]
                assert len(triggered) == 1, (modifiers, name, received)
                _, _, step, _, actual_mode, _ = triggered[0].split()
                assert (step, actual_mode) == (direction, mode), triggered
                print(f"PASS {'+'.join(modifiers + [name])} sends one {mode} action ({direction})",
                      flush=True)

            cmd("hyprctl", "dispatch", 'hl.dsp.submap("prototype-other")')
            key("alt", "Tab")
            assert "custom>>prototype unrelated submap" in presses()
            cmd("hyprctl", "dispatch", 'hl.dsp.submap("reset")')
            print("PASS the unrelated submap still handles Alt+Tab", flush=True)

        focus("B")
        time.sleep(0.15)
        focus("A1")
        key("logo", "Tab")
        until("Super+Tab focuses the other app", lambda: focused().get("title") == "B", timeout=3)
        assert workspace() == 1, "The original Super+Tab workspace action also fired"
        focus("A1")
        key("logo", "grave")
        until("Super+grave focuses the other window of the app",
              lambda: focused().get("title") == "A2", timeout=3)
        reach_other_workspace("alt", "Tab")
        print("PASS the three shortcuts switch apps, windows, and workspaces in the real plugin",
              flush=True)

        cmd("hyprctl", "reload")
        expect(True, "the enabled plugin regains all six chords after Hyprland reload")
        cmd("omarchy", "plugin", "disable", PLUGIN_ID)
        expect(False, "omarchy plugin disable restores all eight stock actions")
        reach_other_workspace("logo", "Tab")
        print("PASS stock Super+Tab works after disabling the plugin", flush=True)
        cmd("omarchy", "plugin", "enable", PLUGIN_ID)
        expect(True, "re-enabling the switcher takes over the same chords again")

        removed = installed.rename(base / "removed-plugin")
        cmd("omarchy-shell", "shell", "rescanPlugins")
        expect(False, "removing the staged plugin restores the stock actions")
        removed.rename(installed)
        cmd("omarchy-shell", "shell", "rescanPlugins")
        cmd("omarchy", "plugin", "enable", PLUGIN_ID)
        expect(True, "restaging the plugin gives it the same chords again")

        os.killpg(panel_host.pid, signal.SIGKILL)
        panel_host.wait(timeout=2)
        expect(False, "the compositor restores stock actions when the shell stops")
        reach_other_workspace("logo", "Tab")
        print("PASS stock Super+Tab works after the shell is killed", flush=True)
    except Exception:
        for log in (base / "hyprland.log", base / "shell.log"):
            if log.exists():
                print(f"\n--- {log.name} ---\n{log.read_text(errors='replace')[-3500:]}",
                      file=sys.stderr)
        raise
    finally:
        for process in reversed(processes):
            stop(process)


def main():
    if os.environ.get("SWITCHER_PROTOTYPE_PRIVATE_BUS") != "1":
        env = dict(os.environ, SWITCHER_PROTOTYPE_PRIVATE_BUS="1")
        os.execvpe("dbus-run-session", ["dbus-run-session", "--", sys.executable, __file__], env)

    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    env = dict(os.environ)
    parent_display = Path(env["XDG_RUNTIME_DIR"]) / env["WAYLAND_DISPLAY"]
    for name in ("DISPLAY", "WAYLAND_SOCKET", "HYPRLAND_INSTANCE_SIGNATURE", "NOTIFY_SOCKET",
                 "QT_QPA_PLATFORMTHEME"):
        env.pop(name, None)
    with tempfile.TemporaryDirectory(prefix="ss-") as temporary:
        base = Path(temporary)
        private_home = base / "user"
        for name, directory in (("XDG_RUNTIME_DIR", base / "r"),
                                ("XDG_CONFIG_HOME", private_home / ".config"),
                                ("XDG_STATE_HOME", private_home / ".local/state"),
                                ("XDG_DATA_HOME", private_home / ".local/share"),
                                ("XDG_CACHE_HOME", private_home / ".cache")):
            directory.mkdir(mode=0o700, parents=True)
            env[name] = str(directory)
        env.update(WAYLAND_DISPLAY=str(parent_display), AQ_DRM_DEVICES="/dev/null",
                   GIO_USE_VFS="local", QT_QPA_PLATFORM="wayland",
                   HYPRLAND_NO_SD_VARS="1", HYPRLAND_NO_SD_NOTIFY="1",
                   SWITCHER_PROTOTYPE_HOME=str(private_home))
        validate(base, env)


if __name__ == "__main__":
    main()
