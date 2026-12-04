#!/usr/bin/env python3
"""Verify runtime shortcuts survive the Hyprland reload used by theme changes.

Run with this plugin enabled on an unlocked Hyprland desktop. The current
theme is preserved; this invokes only its compositor-reload step. Use the
default switcher modifiers. Existing global shortcuts can occupy switcher keys.
"""
import json
import os
import subprocess
import time

EXPECTED = {('TAB', 64): 'App switcher next', ('TAB', 65): 'App switcher prev',
            ('GRAVE', 64): 'Window switcher next', ('GRAVE', 65): 'Window switcher prev',
            ('TAB', 8): 'Workspace switcher next', ('TAB', 9): 'Workspace switcher prev'}
SUBMAP = 'harryxu-super-switcher'


def bindings():
    result = subprocess.check_output(['hyprctl', '-j', 'binds'], text=True)
    return [binding for binding in json.loads(result)
            if (binding['key'].upper(), binding['modmask']) in EXPECTED]


def check_bindings():
    current = bindings()
    for chord, description in EXPECTED.items():
        chord_bindings = [binding for binding in current
                          if (binding['key'].upper(), binding['modmask']) == chord]
        occupied_globally = any(binding.get('submap', '') == '' or is_universal(binding)
                                for binding in chord_bindings if binding.get('description') != description)
        occupied_in_switcher = any(binding.get('submap', '') == SUBMAP or is_universal(binding)
                                   for binding in chord_bindings if binding.get('description') != description)
        for submap, occupied in (('', occupied_globally), (SUBMAP, occupied_in_switcher)):
            installed = sum(binding.get('description') == description and binding.get('submap', '') == submap
                            for binding in chord_bindings)
            if installed != int(not occupied):
                return False
    return True


def is_universal(binding):
    return binding.get('submap_universal') in (True, 'true')


def main():
    env = dict(os.environ, OMARCHY_SHELL_IPC_TIMEOUT='10s')
    plugins = json.loads(subprocess.check_output(['omarchy', 'plugin', 'list', '--json'], env=env, text=True))
    assert any(plugin['id'] == 'harryxu.super-switcher' and plugin['enabled'] for plugin in plugins), 'Enable the switcher first'
    # Startup retries last about 13.5 seconds. Let them expire so they cannot
    # accidentally repair the bindings and hide a missing reload listener.
    print('Waiting for the startup binding-retry window to expire...', flush=True)
    time.sleep(14)
    for attempt in range(2):
        subprocess.run(['hyprctl', 'reload'], check=True, stdout=subprocess.DEVNULL)
        deadline = time.monotonic() + 4
        while time.monotonic() < deadline:
            if check_bindings():
                print(f'PASS reload {attempt + 1}: free global/submap shortcuts restored without duplicates', flush=True)
                break
            time.sleep(0.1)
        else:
            descriptions = [(binding['key'], binding['modmask'], binding.get('description')) for binding in bindings()]
            raise AssertionError(f'Switcher bindings did not recover after reload: {descriptions}')


if __name__ == '__main__':
    main()
