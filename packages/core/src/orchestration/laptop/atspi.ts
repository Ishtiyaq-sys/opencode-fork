export * as LaptopAtspi from "./atspi.js"

import { Effect, Option, Schema } from "effect"
import { LaptopVision } from "./vision.js"

/** Screen bounding box of an accessible element, in logical desktop pixels (`C3`). */
export interface Bounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** A node of a desktop application's accessibility tree, addressed by its child-index path from the desktop (`H4.2.1`, `C3`). */
export interface Node {
  readonly path: ReadonlyArray<number>
  readonly role: string
  readonly name: string
  /** How many children the node really has, so a skeleton can say what it left out. */
  readonly count?: number
  readonly states?: ReadonlyArray<string>
  readonly bounds?: Bounds
  readonly actions?: ReadonlyArray<string>
  /** True for password / secure input fields (`C3`, `G8`); never log typed text and always mask in evidence frames (`C10`). */
  readonly secret?: boolean
  /** What an editable or text element currently holds (first 200 characters); never set for secret fields. */
  readonly value?: string
  /** Set only by `at`: the accessibility interfaces the element offers and how many characters its text holds, to tell an unreadable field from an empty one. */
  readonly interfaces?: ReadonlyArray<string>
  readonly chars?: number
  readonly children?: ReadonlyArray<Node>
}

const BoundsSchema = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
})

const NodeSchema: Schema.Codec<Node> = Schema.Struct({
  path: Schema.Array(Schema.Int),
  role: Schema.String,
  name: Schema.String,
  count: Schema.optionalKey(Schema.Int),
  states: Schema.optionalKey(Schema.Array(Schema.String)),
  bounds: Schema.optionalKey(BoundsSchema),
  actions: Schema.optionalKey(Schema.Array(Schema.String)),
  secret: Schema.optionalKey(Schema.Boolean),
  value: Schema.optionalKey(Schema.String),
  interfaces: Schema.optionalKey(Schema.Array(Schema.String)),
  chars: Schema.optionalKey(Schema.Int),
  children: Schema.optionalKey(Schema.Array(Schema.suspend((): Schema.Codec<Node> => NodeSchema))),
})
const decodeNodes = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(NodeSchema)))

// One self-contained script; the subcommand picks the operation, so no Python module is installed.
const SCRIPT = `
import sys, json, gi
gi.require_version("Atspi", "2.0")
from gi.repository import Atspi
desktop = Atspi.get_desktop(0)
def is_secret(role):
    low = role.lower()
    return low == "password text" or "password" in low
def node(acc, path, depth, limit):
    role = acc.get_role_name() or ""
    name = acc.get_name() or ""
    item = {"path": path, "role": role, "name": name, "count": acc.get_child_count()}
    try:
        states = [s.value_nick for s in acc.get_state_set().get_states()]
        if states:
            item["states"] = states
    except Exception:
        pass
    try:
        comp = acc.get_component_iface()
        if comp is not None:
            ext = comp.get_extents(Atspi.CoordType.SCREEN)
            if ext.width > 0 and ext.height > 0:
                item["bounds"] = {"x": int(ext.x), "y": int(ext.y), "width": int(ext.width), "height": int(ext.height)}
    except Exception:
        pass
    try:
        act = acc.get_action_iface()
        if act is not None:
            actions = [act.get_action_name(i) for i in range(act.get_n_actions()) if act.get_action_name(i)]
            if actions:
                item["actions"] = actions
    except Exception:
        pass
    if is_secret(role):
        item["secret"] = True
    else:
        try:
            # Called on the interface class: on the accessible itself, get_text means another (deprecated) method.
            count = Atspi.Text.get_character_count(acc)
            if 0 < count:
                item["value"] = Atspi.Text.get_text(acc, 0, min(count, 200))
        except Exception:
            pass
        if "value" not in item:
            try:
                if "Value" in acc.get_interfaces():
                    item["value"] = str(Atspi.Value.get_current_value(acc))
            except Exception:
                pass
    if depth < limit:
        kids = []
        for i in range(acc.get_child_count()):
            child = acc.get_child_at_index(i)
            if child is not None:
                kids.append(node(child, path + [i], depth + 1, limit))
        item["children"] = kids
    return item
def resolve(path):
    acc = desktop
    for i in path:
        acc = acc.get_child_at_index(i)
    return acc
cmd = sys.argv[1]
if cmd == "apps":
    print(json.dumps([node(desktop.get_child_at_index(i), [i], 0, 0) for i in range(desktop.get_child_count()) if desktop.get_child_at_index(i) is not None]))
elif cmd == "tree":
    name, limit = sys.argv[2], int(sys.argv[3])
    apps = [i for i in range(desktop.get_child_count()) if desktop.get_child_at_index(i) is not None and (desktop.get_child_at_index(i).get_name() or "") == name]
    print(json.dumps([node(desktop.get_child_at_index(i), [i], 0, limit) for i in apps]))
elif cmd == "at":
    target = resolve(json.loads(sys.argv[2]))
    item = node(target, json.loads(sys.argv[2]), 0, 0)
    try:
        item["interfaces"] = list(target.get_interfaces())
        if "Text" in item["interfaces"]:
            item["chars"] = Atspi.Text.get_character_count(target)
    except Exception as error:
        item["interfaces"] = item.get("interfaces", []) + ["error: " + str(error)]
    print(json.dumps([item]))
elif cmd == "sub":
    where = json.loads(sys.argv[2])
    print(json.dumps([node(resolve(where), where, 0, int(sys.argv[3]))]))
elif cmd == "act":
    acc = resolve(json.loads(sys.argv[2]))
    action = acc.get_action_iface()
    names = [action.get_action_name(i) for i in range(action.get_n_actions())]
    action.do_action(names.index(sys.argv[3]) if sys.argv[3] in names else 0)
    print("[]")
elif cmd == "active":
    out = []
    depth = int(sys.argv[2]) if len(sys.argv) > 2 else 0
    for i in range(desktop.get_child_count()):
        app = desktop.get_child_at_index(i)
        for j in range(app.get_child_count() if app is not None else 0):
            win = app.get_child_at_index(j)
            if win is not None and win.get_state_set().contains(Atspi.StateType.ACTIVE):
                out.append(node(win, [i, j], 0, depth))
    print(json.dumps(out))
elif cmd == "text":
    Atspi.EditableText.set_text_contents(resolve(json.loads(sys.argv[2])), sys.argv[3])
    print("[]")
`

const run = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    if (!LaptopVision.which("python3"))
      return yield* new LaptopVision.VisionError({ message: "python3 is not installed" })
    if (LaptopVision.borrowsBus(yield* LaptopVision.DisplayEnv))
      return yield* new LaptopVision.VisionError({ message: "This virtual display (xvfb) has no accessibility bus of its own, so its elements cannot be read, and those of the person's real desktop must not be touched. Use laptop_screen and laptop_input here, or start the default backend (kwin)." })
    const output = yield* LaptopVision.exec("python3", ["-c", SCRIPT, ...args])
    return Option.getOrElse(decodeNodes(output.trim() || "[]"), () => [] as ReadonlyArray<Node>)
  })

/** Running applications that expose an accessibility tree. */
export const apps = () => run(["apps"])

/** The title of the focused top-level window, or undefined when no application reports one (the only way to ask on Wayland). */
export const activeTitle = () =>
  run(["active"]).pipe(
    Effect.map((windows) => windows[0]?.name),
    Effect.orElseSucceed(() => undefined),
  )

/** Whether the focused top-level window currently exposes any password/secure field in its accessibility tree (`G8`, `G15`). */
export const activeHasSecretField = (depth = 6): Effect.Effect<boolean> =>
  run(["active", String(depth)]).pipe(
    Effect.map((windows) => {
      const hasSecret = (node: Node): boolean =>
        node.secret === true || (node.children ?? []).some(hasSecret)
      return windows.some(hasSecret)
    }),
    Effect.orElseSucceed(() => false),
  )

/** The accessibility tree of an application, `depth` levels deep. */
export const tree = (app: string, depth = 8) => run(["tree", app, String(depth)])

/** The node at a child-index path as it is now, or undefined when the path no longer leads anywhere (`STALE_REF` check). */
export const at = (where: ReadonlyArray<number>) =>
  run(["at", JSON.stringify(where)]).pipe(
    Effect.map((nodes) => nodes[0]),
    Effect.orElseSucceed(() => undefined),
  )

/** One subtree, `depth` levels below the node at `where` (progressive expansion of a skeleton). */
export const subtree = (where: ReadonlyArray<number>, depth = 2) => run(["sub", JSON.stringify(where), String(depth)])

/** Performs a named action (for example "click" or "press") on a node. */
export const act = (path: ReadonlyArray<number>, action = "click") =>
  run(["act", JSON.stringify(path), action]).pipe(Effect.asVoid)

/** Replaces the text of an editable node. */
export const setText = (path: ReadonlyArray<number>, text: string) =>
  run(["text", JSON.stringify(path), text]).pipe(Effect.asVoid)

/** The first node with this role and accessible name, so desktop apps are driven by element name (`H4.2`). */
export const find = (nodes: ReadonlyArray<Node>, role: string, name: string): Node | undefined =>
  nodes.reduce<Node | undefined>(
    (found, item) => found ?? (item.role === role && item.name === name ? item : find(item.children ?? [], role, name)),
    undefined,
  )

/** Collects every bounding box marked as a password/secure field (`C3`, `G8`, `C10`). */
export const secretBounds = (nodes: ReadonlyArray<Node>): ReadonlyArray<Bounds> =>
  nodes.flatMap((item) => [
    ...(item.secret && item.bounds ? [item.bounds] : []),
    ...secretBounds(item.children ?? []),
  ])

/** Returns the client-area bounds of the first top-level window/dialog in an AT-SPI tree (used for SSD inset mapping). */
export const clientBounds = (nodes: ReadonlyArray<Node>): Bounds | undefined =>
  nodes.reduce<Bounds | undefined>(
    (found, item) =>
      found ??
      ((item.role === "dialog" || item.role === "frame" || item.role === "window" || item.role === "alert") && item.bounds
        ? item.bounds
        : clientBounds(item.children ?? [])),
    undefined,
  )

/** Returns the logical screen centre of a node's bounds, when known (`B6`). */
export const centerOf = (node: Pick<Node, "bounds">) =>
  node.bounds
    ? { x: Math.round(node.bounds.x + node.bounds.width / 2), y: Math.round(node.bounds.y + node.bounds.height / 2) }
    : undefined
