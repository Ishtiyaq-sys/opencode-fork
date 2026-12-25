import { Recipe } from "@opencode/core/recipe"
import { Plugin } from "@opencode/plugin/tui"
import { createResource, createSignal, Show } from "solid-js"
import { useDialog } from "../../ui/dialog"
import { DialogPrompt } from "../../ui/dialog-prompt"
import { DialogSelect, type DialogSelectOption } from "../../ui/dialog-select"
import { useToast } from "../../ui/toast"

const id = "opencode.recipe"

type RecipeOptionValue =
  | { readonly kind: "save" }
  | { readonly kind: "workflow" }
  | { readonly kind: "run"; readonly recipe: Recipe.RecipeSummary }

export function parseRecipeCommand(input: string | undefined): {
  readonly subcommand: "list" | "save" | "run"
  readonly name?: string
  readonly args: readonly string[]
} {
  const parts = (input ?? "").trim().split(/\s+/).filter(Boolean)
  const head = (parts[0] ?? "list").toLowerCase()
  if (head === "save") return { subcommand: "save", name: parts[1], args: parts.slice(2) }
  if (head === "run") return { subcommand: "run", name: parts[1], args: parts.slice(2) }
  if (head === "list") return { subcommand: "list", args: parts.slice(1) }
  return { subcommand: "run", name: parts[0], args: parts.slice(1) }
}

export function extractSessionSteps(context: Plugin.Context): string[] {
  const route = context.ui.router.current()
  if (route.type !== "session") return []
  return context.data.session.message
    .list(route.sessionID)
    .flatMap((message) => (message.type === "user" && message.text.trim() ? [message.text.trim()] : []))
}

export function extractWorkflow(context: Plugin.Context): string[] {
  const route = context.ui.router.current()
  if (route.type !== "session") return []
  return Recipe.workflowSteps(
    context.data.session.message.list(route.sessionID).flatMap((message) =>
      message.type !== "assistant"
        ? []
        : message.content.flatMap((part) =>
            part.type === "tool" && part.state.status === "completed"
              ? [{ tool: part.name, input: part.state.input, outcome: part.state.metadata?.outcome }]
              : [],
          ),
    ),
  )
}

export function RecipeDialog(props: {
  context: Plugin.Context
  initialMode?: "list" | "save"
  initialName?: string
  onRun?: (recipe: Recipe.RecipeSummary, promptText: string) => Promise<void> | void
}) {
  const dialog = useDialog()
  const toast = useToast()
  const directory = () => props.context.data.location.default()?.directory ?? process.cwd()
  const [mode, setMode] = createSignal<"list" | "save" | "args">(props.initialMode ?? "list")
  const [workflow, setWorkflow] = createSignal(false)
  const proven = extractWorkflow(props.context)
  const [selected, setSelected] = createSignal<Recipe.RecipeSummary | undefined>()
  const [recipes, { refetch }] = createResource(directory, (dir) => Recipe.listRecipes(dir))

  const runRecipe = async (recipe: Recipe.RecipeSummary, rawArgs: string) => {
    const args = rawArgs.trim() ? rawArgs.trim().split(/\s+/) : []
    const text = Recipe.expandRecipe(recipe.template, args)
    if (props.onRun) {
      await props.onRun(recipe, text)
      dialog.clear()
      return
    }
    const route = props.context.ui.router.current()
    if (route.type !== "session") {
      toast.show({ variant: "warning", message: "Open a session before running a recipe" })
      return
    }
    await props.context.client.session
      .prompt({ sessionID: route.sessionID, text })
      .then(() => {
        toast.show({ variant: "success", message: `Running recipe /${recipe.name}` })
        dialog.clear()
      })
      .catch((error: unknown) => toast.error(error))
  }

  const saveFromSession = async (rawName: string) => {
    const clean = Recipe.sanitizeRecipeName(rawName)
    if (!clean) {
      toast.show({ variant: "error", message: "Recipe name must use letters, digits, hyphens, or underscores" })
      return
    }
    const steps = workflow() ? proven : extractSessionSteps(props.context)
    const finalSteps = steps.length > 0 ? steps : ["Describe the steps for this recipe using $ARGUMENTS"]
    await Recipe.saveRecipe(directory(), {
      name: clean,
      description: workflow() ? `Proven workflow (${clean})` : `Saved recipe from session (${clean})`,
      steps: finalSteps,
    })
      .then((saved) => {
        toast.show({ variant: "success", message: `Saved recipe /${saved.name} to ${saved.path}` })
        setMode("list")
        return refetch()
      })
      .catch((error: unknown) => toast.error(error))
  }

  const options = (): DialogSelectOption<RecipeOptionValue>[] => [
    {
      title: "+ Save current session as recipe",
      category: "Actions",
      value: { kind: "save" },
      description: "Writes a reusable markdown command under .opencode/commands/",
    },
    ...(proven.length === 0
      ? []
      : [
          {
            title: "+ Save the proven work of this session as a workflow",
            category: "Actions",
            value: { kind: "workflow" as const },
            description: "The same missions and checks again, for something else",
          },
        ]),
    ...(recipes() ?? []).map((recipe) => ({
      title: `/${recipe.name}`,
      category: "Saved recipes",
      value: { kind: "run" as const, recipe },
      description: recipe.description || (recipe.params.length > 0 ? `Params: ${recipe.params.join(", ")}` : "Command recipe"),
    })),
  ]

  return (
    <Show
      when={mode() === "list"}
      fallback={
        <Show
          when={mode() === "save"}
          fallback={
            <DialogPrompt
              title={`Run /${selected()?.name ?? "recipe"}`}
              placeholder={
                selected()?.params.length
                  ? `Arguments for ${selected()!.params.join(" ")}`
                  : "Optional arguments"
              }
              onConfirm={(value) => {
                const target = selected()
                if (target) void runRecipe(target, value)
              }}
              onCancel={() => setMode("list")}
            />
          }
        >
          <DialogPrompt
            title={workflow() ? "Save workflow" : "Save session as recipe"}
            placeholder="recipe-name"
            value={props.initialName ?? ""}
            onConfirm={(value) => void saveFromSession(value)}
            onCancel={() => setMode("list")}
          />
        </Show>
      }
    >
      <DialogSelect<RecipeOptionValue>
        title="Recipes"
        placeholder="Search saved recipes..."
        options={options()}
        onSelect={(option) => {
          if (option.value.kind !== "run") {
            setWorkflow(option.value.kind === "workflow")
            setMode("save")
            return
          }
          const recipe = option.value.recipe
          setSelected(recipe)
          if (recipe.params.length > 0) {
            setMode("args")
            return
          }
          void runRecipe(recipe, "")
        }}
        onCancel={() => dialog.clear()}
      />
    </Show>
  )
}

function Commands(props: { context: Plugin.Context }) {
  const toast = useToast()
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "recipe.manage",
        title: "Save, list or run recipes",
        group: "Session",
        slash: { name: "recipe", arguments: true },
        palette: true,
        async run(input) {
          const parsed = parseRecipeCommand(input)
          if (parsed.subcommand === "save") {
            props.context.ui.dialog.show(() => (
              <RecipeDialog context={props.context} initialMode="save" initialName={parsed.name} />
            ))
            return
          }
          if (parsed.subcommand === "run" && parsed.name) {
            const dir = props.context.data.location.default()?.directory ?? process.cwd()
            const all = await Recipe.listRecipes(dir)
            const match = all.find((item) => item.name === parsed.name)
            if (!match) {
              toast.show({ variant: "warning", message: `Recipe "${parsed.name}" not found` })
              props.context.ui.dialog.show(() => <RecipeDialog context={props.context} />)
              return
            }
            const route = props.context.ui.router.current()
            if (route.type !== "session") {
              toast.show({ variant: "warning", message: "Open a session before running a recipe" })
              return
            }
            const text = Recipe.expandRecipe(match.template, parsed.args)
            await props.context.client.session
              .prompt({ sessionID: route.sessionID, text })
              .then(() => toast.show({ variant: "success", message: `Running recipe /${match.name}` }))
              .catch((error: unknown) => toast.error(error))
            return
          }
          props.context.ui.dialog.show(() => <RecipeDialog context={props.context} />)
        },
      },
    ],
  }))
  return null
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.slot({ append: "app", render: () => <Commands context={context} /> })
  },
})
