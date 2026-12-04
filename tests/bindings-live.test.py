#!/usr/bin/env python3
"""Verify runtime shortcuts survive the Hyprland reload used by theme changes.

Run with this plugin enabled on an unlocked Hyprland desktop. The current
theme is preserved; this invokes only its compositor-reload step. Use the
default switcher modifiers. Existing global shortcuts can occupy switcher keys.
"""
from collections import Counter
import json
import os
from pathlib import Path
import subprocess
import time

EXPECTED = {('TAB', 64): 'App switcher next', ('TAB', 65): 'App switcher prev',
            ('GRAVE', 64): 'Window switcher next', ('GRAVE', 65): 'Window switcher prev',
            ('TAB', 8): 'Workspace switcher next', ('TAB', 9): 'Workspace switcher prev'}
SUBMAP = 'harryxu-super-switcher'
SWITCHER_KEYS = Path(__file__).resolve().parents[1] / 'SwitcherKeys.js'


def bindings():
    result = subprocess.check_output(['hyprctl', '--batch', 'j/binds;/binds'], text=True)
    parsed = subprocess.run(['node', '-e', r'''
        const fs = require('node:fs')
        const vm = require('node:vm')
        const context = { module: { exports: {} } }
        const source = fs.readFileSync(process.argv[1], 'utf8').replace(/^\.pragma library\s*/, '')
        vm.runInNewContext(source, context)
        process.stdout.write(JSON.stringify(context.module.exports.parseBindingSnapshot(fs.readFileSync(0, 'utf8'))))
    ''', SWITCHER_KEYS], input=result, text=True, capture_output=True, check=True)
    return json.loads(parsed.stdout)


def switcher_shortcuts():
    shortcuts = Counter()
    for binding in bindings():
        key = binding['key'].upper()
        if key == 'CODE:49':
            key = 'GRAVE'
        elif not key:
            key = {23: 'TAB', 49: 'GRAVE'}.get(binding['keycode'])
        elif key == 'QUOTELEFT':
            key = 'GRAVE'
        scope = binding['submap']
        description = EXPECTED.get((key, binding['modmask']))
        if description is not None and scope in ('', SUBMAP) and description == binding.get('description'):
            shortcuts[(scope, key, binding['modmask'], description)] += 1
    return shortcuts


def main():
    env = dict(os.environ, OMARCHY_SHELL_IPC_TIMEOUT='10s')
    plugins = json.loads(subprocess.check_output(['omarchy', 'plugin', 'list', '--json'], env=env, text=True))
    assert any(plugin['id'] == 'harryxu.super-switcher' and plugin['enabled'] for plugin in plugins), 'Enable the switcher first'
    # Startup retries last about 13.5 seconds. Let them expire so they cannot
    # accidentally repair the bindings and hide a missing reload listener.
    print('Waiting for the startup binding-retry window to expire...', flush=True)
    time.sleep(14)
    expected = switcher_shortcuts()
    assert expected and max(expected.values()) == 1, f'Invalid initial bindings: {expected}'
    for attempt in range(2):
        subprocess.run(['hyprctl', 'reload'], check=True, stdout=subprocess.DEVNULL)
        deadline = time.monotonic() + 4
        while time.monotonic() < deadline:
            current = switcher_shortcuts()
            if current == expected:
                print(f'PASS reload {attempt + 1}: global/submap shortcuts restored without duplicates', flush=True)
                break
            time.sleep(0.1)
        else:
            raise AssertionError(f'Switcher bindings did not recover after reload: {current}')


if __name__ == '__main__':
    main()
