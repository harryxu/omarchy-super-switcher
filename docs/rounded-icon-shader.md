# Rounded icon shader build record

[`SwitcherIcon.qml`](../SwitcherIcon.qml) loads the bundled
[`assets/rounded-icon.frag.qsb`](../assets/rounded-icon.frag.qsb). The build below
reproduces it byte for byte from [`assets/rounded-icon.frag`](../assets/rounded-icon.frag).
Both files match the copies at the v0.7.1 commit `e57ce4f065a27e4ef1dee27bd88fb004f1ca75ca`.

The build was verified on Arch Linux x86_64 with `/usr/lib/qt6/bin/qsb`
6.12.0 (`qt6-shadertools` `6.12.0-1`, `qt6-base` `6.12.0-3`, and `zlib`
`1:1.3.2-4`). Run the following from the repository root with that toolchain.

```bash
(
  set -eu
  /usr/lib/qt6/bin/qsb --version
  sha256sum --check <<'SHA256'
0066fb7c9d25a58aa21718355369598899895d056e46164e2448634094c70ddf  assets/rounded-icon.frag
878bbca22a695360ca1f451d2b75b81ba65ab4950a5dc7dba84dd44ae51159cd  assets/rounded-icon.frag.qsb
SHA256

  shader_tmp=$(mktemp)
  trap 'unlink "$shader_tmp"' EXIT
  /usr/lib/qt6/bin/qsb --glsl '100 es,120,150' \
    -o "$shader_tmp" assets/rounded-icon.frag
  cmp assets/rounded-icon.frag.qsb "$shader_tmp"
)
```

The checksum check prints `OK` for both files. A successful `cmp` exits silently
with status 0, confirming that the rebuilt output matches the bundled shader.
