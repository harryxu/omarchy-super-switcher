// Use the real switcher's input tracking and event dispatch in the host fixture.
const fs = require("node:fs")
const vm = require("node:vm")

const source = fs.readFileSync(process.argv[2], "utf8").replace(/^\.pragma library\s*/, "")
const context = vm.createContext({})
vm.runInContext(source, context)

const specs = [
  ["SUPER + TAB", "apps", 1, 1],
  ["SUPER + SHIFT + TAB", "apps", -1, 1],
  ["SUPER + GRAVE", "windows", 1, 1],
  ["SUPER + SHIFT + GRAVE", "windows", -1, 1],
  ["ALT + TAB", "workspaces", 1, 2],
  ["ALT + SHIFT + TAB", "workspaces", -1, 2]
]

const bindings = specs.map(([key, mode, direction, count]) => `{
  key = "${key}", originalCount = ${count},
  description = "Prototype: ${mode} ${direction > 0 ? "next" : "previous"}",
  action = function() ${context.cycleCommand(direction, mode, true)} end
}`)

process.stdout.write(context.trackShortcutCommand() + "\nreturn {\n" + bindings.join(",\n") + "\n}\n")
