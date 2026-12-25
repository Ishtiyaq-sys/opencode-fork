import { Plugin } from "@opencode/plugin/tui"
import { TuiKeybind } from "../../config/keybind"

/** The keyboard map: every registered binding with the keys it has right now, read from the same registry the palette uses. */
export default Plugin.define({
  id: "opencode.keys",
  setup(context) {
    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "keys.show",
          title: "Show the keyboard map",
          group: "Help",
          palette: true,
          slash: { name: "keys" },
          async run() {
            await context.ui.dialog.select({
              title: "Keys",
              placeholder: "Search keys",
              options: Object.entries(TuiKeybind.Descriptions).flatMap(([name, description]) => {
                const keys = context.keymap.shortcuts(name)
                return keys.length === 0 ? [] : [{ title: description, value: name, footer: keys.join(" · "), category: name.split(".")[0] }]
              }),
            })
          },
        },
      ],
    }))
  },
})
