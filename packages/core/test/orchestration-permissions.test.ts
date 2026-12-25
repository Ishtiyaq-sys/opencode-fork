import { Schema } from "effect"
import { describe, expect, test } from "bun:test"
import { Agent } from "@opencode/core/agent"
import { OrchestrationGuard } from "@opencode/core/orchestration/guard"
import { OrchestrationPlugin } from "@opencode/core/orchestration/plugin"
import { OrchestrationPrompt } from "@opencode/core/orchestration/prompt"
import { OrchestrationRun } from "@opencode/core/orchestration/run"
import { Config } from "@opencode/core/config"
import { OrchestrationSettings } from "@opencode/core/orchestration/settings"
import { Permission } from "@opencode/core/permission"
import { Document, Info } from "@opencode/schema/config"
import { ConfigExperimental } from "@opencode/schema/config/experimental"

const buildAgentRuleset = (template: OrchestrationPrompt.Template, extra: Permission.Ruleset) => {
  const base = Agent.Info.default(OrchestrationPrompt.agentID[template])
  return [...base.permissions, ...extra]
}

describe("Orchestration permission rulesets (U5)", () => {
  test("worker ruleset keeps full skills/subagent/question, scopes explicit globs, and unlocks edits when empty", () => {
    const agentRules = buildAgentRuleset("worker", OrchestrationPlugin.WORKER_PERMISSIONS)
    const scopedRules = [...agentRules, ...OrchestrationRun.workerSessionPermissions(["src/payments/*"])]

    expect(Permission.evaluate("edit", "src/payments/a/b.ts", scopedRules).effect).toBe("allow")
    expect(Permission.evaluate("edit", "src/other.ts", scopedRules).effect).toBe("deny")
    expect(Permission.evaluate("subagent", "general", scopedRules).effect).toBe("allow")
    expect(Permission.evaluate("question", "*", scopedRules).effect).toBe("allow")
    expect(Permission.evaluate("orchestration_run", "*", scopedRules).effect).toBe("deny")
    expect(Permission.evaluate("orchestration_delegate", "*", scopedRules).effect).toBe("deny")
    expect(Permission.evaluate("orchestration_verdict", "*", scopedRules).effect).toBe("deny")
    expect(Permission.evaluate("orchestration_done", "*", scopedRules).effect).toBe("allow")
    expect(Permission.evaluate("orchestration_escalate", "*", scopedRules).effect).toBe("allow")

    const unrestrictedWorkerRules = [...agentRules, ...OrchestrationRun.workerSessionPermissions([])]
    expect(Permission.evaluate("edit", "src/payments/a/b.ts", unrestrictedWorkerRules).effect).toBe("allow")
    expect(Permission.evaluate("edit", "README.md", unrestrictedWorkerRules).effect).toBe("allow")
  })

  test("a domain pack's denied tools are denied for the worker, whatever the base allows", () => {
    const rules = [
      ...buildAgentRuleset("worker", OrchestrationPlugin.WORKER_PERMISSIONS),
      ...OrchestrationRun.workerSessionPermissions(["src/*"], ["webfetch", "websearch"]),
    ]
    expect(Permission.evaluate("webfetch", "*", rules).effect).toBe("deny")
    expect(Permission.evaluate("websearch", "*", rules).effect).toBe("deny")
    expect(Permission.evaluate("edit", "src/a.ts", rules).effect).toBe("allow")
  })

  test("skill access: a worker may load any skill, unless a caller's rule denies it", () => {
    const base = buildAgentRuleset("worker", OrchestrationPlugin.WORKER_PERMISSIONS)
    const unrestricted = [...base, ...OrchestrationRun.workerSessionPermissions(["src/*"])]
    expect(Permission.evaluate("skill", "react", unrestricted).effect).toBe("allow")
    const named = [...base, ...OrchestrationRun.workerSessionPermissions(["src/*"], [], [{ action: "skill", resource: "*", effect: "allow" }, { action: "skill", resource: "electrical", effect: "deny" }])]
    expect(Permission.evaluate("skill", "plumbing", named).effect).toBe("allow")
    expect(Permission.evaluate("skill", "plumbing@2", named).effect).toBe("allow")
    expect(Permission.evaluate("skill", "react", named).effect).toBe("allow")
    expect(Permission.evaluate("skill", "electrical", named).effect).toBe("deny")
  })

  test("verifier ruleset keeps files read-only and protects .env while unlocking all shell/verification tools", () => {
    const verifierRules = buildAgentRuleset("verifier", OrchestrationPlugin.VERIFIER_PERMISSIONS)

    expect(Permission.evaluate("edit", "src/a.ts", verifierRules).effect).toBe("deny")
    expect(Permission.evaluate("write", "src/a.ts", verifierRules).effect).toBe("deny")
    expect(Permission.evaluate("patch", "src/a.ts", verifierRules).effect).toBe("deny")
    expect(Permission.evaluate("orchestration_done", "*", verifierRules).effect).toBe("deny")
    expect(Permission.evaluate("orchestration_escalate", "*", verifierRules).effect).toBe("deny")
    expect(Permission.evaluate("orchestration_run", "*", verifierRules).effect).toBe("deny")

    expect(Permission.evaluate("read", "src/a.ts", verifierRules).effect).toBe("allow")
    expect(Permission.evaluate("read", ".env", verifierRules).effect).toBe("deny")
    expect(Permission.evaluate("read", "config/.env.production", verifierRules).effect).toBe("deny")
    expect(Permission.evaluate("read", ".env.example", verifierRules).effect).toBe("allow")
    expect(Permission.evaluate("grep", "*", verifierRules).effect).toBe("allow")
    expect(Permission.evaluate("glob", "*", verifierRules).effect).toBe("allow")

    expect(Permission.evaluate("shell", "bun test src", verifierRules).effect).toBe("allow")
    expect(Permission.evaluate("shell", "bun run typecheck:tsc", verifierRules).effect).toBe("allow")
    expect(Permission.evaluate("shell", "git diff HEAD", verifierRules).effect).toBe("allow")
    expect(Permission.evaluate("shell", "node check.mjs", verifierRules).effect).toBe("allow")
    expect(Permission.evaluate("shell", "pwd", verifierRules).effect).toBe("allow")
    expect(Permission.evaluate("shell", "wc -l src/a.ts", verifierRules).effect).toBe("allow")

    expect(Permission.evaluate("shell", "git show HEAD:.env", verifierRules).effect).toBe("deny")
    expect(Permission.evaluate("shell", "git show HEAD:.env.example", verifierRules).effect).toBe("allow")
    expect(Permission.evaluate("orchestration_verdict", "*", verifierRules).effect).toBe("allow")
  })

  test("lead ruleset allows shell, skills, read, search, delegate, done, and escalate while delegating edits", () => {
    const leadRules = buildAgentRuleset("lead", OrchestrationPlugin.LEAD_PERMISSIONS)

    expect(Permission.evaluate("shell", "ls", leadRules).effect).toBe("allow")
    expect(Permission.evaluate("skill", "ui-design", leadRules).effect).toBe("allow")
    expect(Permission.evaluate("edit", "src/a.ts", leadRules).effect).toBe("deny")
    expect(Permission.evaluate("orchestration_verdict", "*", leadRules).effect).toBe("deny")
    expect(Permission.evaluate("orchestration_run", "*", leadRules).effect).toBe("deny")

    expect(Permission.evaluate("read", "src/a.ts", leadRules).effect).toBe("allow")
    expect(Permission.evaluate("read", ".env", leadRules).effect).toBe("ask")
    expect(Permission.evaluate("read", ".env.example", leadRules).effect).toBe("allow")
    expect(Permission.evaluate("grep", "*", leadRules).effect).toBe("allow")
    expect(Permission.evaluate("glob", "*", leadRules).effect).toBe("allow")
    expect(Permission.evaluate("orchestration_delegate", "*", leadRules).effect).toBe("allow")
    expect(Permission.evaluate("orchestration_done", "*", leadRules).effect).toBe("allow")
    expect(Permission.evaluate("orchestration_escalate", "*", leadRules).effect).toBe("allow")
  })
})

describe("disposable directories are closed to nodes", () => {
  const dir = "/repo"
  const roots = OrchestrationGuard.DEFAULT_DISPOSABLE
  test("file tools targeting scratch, evaluations or .tmp are refused, however the path is spelled", () => {
    const hit = (tool: string, input: unknown) => OrchestrationGuard.ephemeralTarget(tool, input, dir, roots)
    expect(hit("read", { path: "scratch/a.ts" })).toBe("scratch/a.ts")
    expect(hit("read", { filePath: "/repo/evaluations/run/x.json" })).toBe("/repo/evaluations/run/x.json")
    expect(hit("write", { path: "src/../.tmp/x.ts", content: "" })).toBe("src/../.tmp/x.ts")
    expect(hit("glob", { pattern: "scratch/**/*.ts" })).toBe("scratch/**/*.ts")
    expect(hit("grep", { pattern: "todo", path: "scratch" })).toBe("scratch")
    expect(hit("patch", { patch: "*** Begin Patch\n*** Update File: src/a.ts\n*** Move to: scratch/a.ts\n*** End Patch" })).toBe("scratch/a.ts")
  })

  test("project paths, text searches that mention scratch, shell and other tools are left alone", () => {
    const hit = (tool: string, input: unknown) => OrchestrationGuard.ephemeralTarget(tool, input, dir, roots)
    expect(hit("read", { path: "src/scratch.ts" })).toBeUndefined()
    expect(hit("read", { path: "packages/app/scratch/a.ts" })).toBeUndefined()
    expect(hit("read", { path: "../elsewhere/scratch/a.ts" })).toBeUndefined()
    expect(hit("grep", { pattern: "scratchpad" })).toBeUndefined()
    expect(hit("shell", { command: "grep -rn scratch src" })).toBeUndefined()
    expect(hit("shell", { command: "bun test src/scratch.test.ts" })).toBeUndefined()
    expect(OrchestrationGuard.isEphemeralGlob("scratch/*", roots)).toBe(true)
    expect(OrchestrationGuard.isEphemeralGlob("./.tmp/**", roots)).toBe(true)
    expect(OrchestrationGuard.isEphemeralGlob("src/*", roots)).toBe(false)
  })

  test("shell commands that name a disposable path or cd into one are refused, and the list is configurable", () => {
    const hit = (command: string, list = roots) => OrchestrationGuard.ephemeralTarget("shell", { command }, dir, list)
    expect(hit("cat scratch/a.ts | head")).toBe("scratch/a.ts")
    expect(hit("cd evaluations && ls")).toBe("evaluations")
    expect(hit("bun run ./.tmp/x.ts")).toBe("./.tmp/x.ts")
    expect(hit("cat sandbox/a.ts")).toBeUndefined()
    expect(hit("cat sandbox/a.ts", ["sandbox"])).toBe("sandbox/a.ts")
    expect(hit("cat scratch/a.ts", ["sandbox"])).toBeUndefined()
  })
})

describe("which shell commands only read", () => {
  const part = OrchestrationGuard.mutatingPart
  test("read-only commands, pipelines, quoted operators and test runs pass", () => {
    for (const command of [
      "ls -la src",
      "git status --short",
      "git -C packages/core status --short",
      "git log --oneline | head -5",
      "grep -rn foo src | wc -l",
      "grep 'a > b && rm -rf /' src",
      "jq '.dependencies | keys' package.json",
      "find src -maxdepth 2 -type d | sort | head -80 && printf '\\n--- tests ---\\n' && find test -maxdepth 1 -type f | head -30",
      "find src -maxdepth 2 -type d | sort | head -80 && printf '\n--- tests ---\n' && find test -maxdepth 1 -type f | head -30",
      "bun test test/a.test.ts",
      "bun run typecheck 2>&1 | tail -3",
      "bun run check",
      "bun --cwd packages/core run lint",
      "(cd packages/core && bun test)",
      "command -v qdbus6 || command -v qdbus || true",
      "[[ -f package.json ]] && echo ok",
      "FOO=1 cat a.ts",
      "find . -name '*.ts'",
      "echo hi > /dev/null",
    ])
      expect(part(command)).toBeUndefined()
  })
  test("anything that writes, installs, deletes or cannot be read as plainly read-only is refused", () => {
    for (const command of [
      "echo x > f",
      "cat a >> b",
      "tee f",
      "rm a",
      "mv a b",
      "cp a b",
      "mkdir d",
      "git add .",
      "git commit -m x",
      "git diff --output=out.patch",
      "bun install",
      "bun add x",
      "bun run build",
      "sed -i s/a/b/ f",
      "sed '-i' s/a/b/ f",
      "find . -delete",
      "find . \"-delete\"",
      "find . -exec rm {} ;",
      "fd -x rm",
      "cat $(rm a)",
      "echo \"$(rm a)\"",
      "echo 'unterminated",
      "ls `touch f`",
      "curl -o f http://x",
      "python3 -c 1",
      "ls; rm a",
    ])
      expect(part(command)).toBeDefined()
  })
})

describe("layered orchestration settings", () => {
  test("a project config enabling orchestration or overriding one field inherits directory from global config", () => {
    const doc = (orchestration: NonNullable<ConstructorParameters<typeof ConfigExperimental.Info>[0]>["orchestration"]) =>
      new Document({
        type: "document",
        info: new Info({ experimental: new ConfigExperimental.Info({ orchestration }) }),
      })
    const fromBool = OrchestrationSettings.read([doc({ directory: "/master/tree" }), doc(true)])
    expect(fromBool.directory).toBe("/master/tree")
    const fromPartial = OrchestrationSettings.read([
      doc({ directory: "/master/tree", dispatch: "auto" }),
      doc({ isolate_workers: true }),
    ])
    expect(fromPartial.directory).toBe("/master/tree")
    expect(fromPartial.isolateWorkers).toBe(true)
    expect(fromPartial.dispatch).toBe("auto")
  })
})

describe("model profiles", () => {
  test("the active profile's tiers win over the configured ones; a project layer can pick another", () => {
    const layer = (experimental: unknown) => new Document({ type: "document", info: Schema.decodeUnknownSync(Info)({ experimental }) })
    const ref = (model: string) => `acme/${model}`
    const base = layer({
      orchestration: { tiers: { frontier: ref("plain"), cheap: ref("plain") } },
      model_profiles: { split: { tiers: { cheap: ref("small") } }, one: { model: ref("solo") } },
      model_profile: "split",
    })
    const cheap = (...entries: Document[]) => String(OrchestrationSettings.read(entries).tiers.cheap?.id)
    expect(cheap(base)).toBe("small")
    expect(String(OrchestrationSettings.read([base]).tiers.frontier?.id)).toBe("plain")
    expect(cheap(base, layer({ model_profile: "one" }))).toBe("plain")
    expect(String(Config.modelProfile([base, layer({ model_profile: "one" })])?.model?.model)).toBe("solo")
    // An unknown name changes nothing.
    expect(Config.modelProfile([base, layer({ model_profile: "gone" })])).toBeUndefined()
  })
})

describe("commands that run other commands are judged by the command they run", () => {
  const part = OrchestrationGuard.mutatingPart
  test("wrapped read-only commands and type checks are not blocked", () => {
    for (const command of ["timeout 60 bun test", "time bun test", "nice -n 10 bun test", "env CI=1 bun test", "rg -l foo | xargs wc -l", "rg -l foo | xargs -I{} grep -n bar {}", "fd -e ts | xargs -n 1 head -3", "bunx tsc --noEmit", "npx tsc --noEmit -p .", "git -C packages/core status", "bun run test"])
      expect(part(command)).toBeUndefined()
  })
  test("a wrapper cannot launder a write", () => {
    for (const command of ["env rm -rf src", "timeout 5 rm a", "nice touch f", "time -o report.txt ls", "ls | xargs rm", "rg -l x | xargs -I{} sed -i s/a/b/ {}", "nohup mv a b", "bunx tsc", "npx prettier --write ."])
      expect(part(command)).toBeDefined()
  })
})

describe("the Keel CLI is classified by sub-command", () => {
  const part = OrchestrationGuard.mutatingPart
  const runtime = "/home/person/.local/share/keel/runtime/current/scripts/keel"
  test("read-only diagnostics and Keel's own bookkeeping run directly", () => {
    for (const command of [
      "keel --help", "keel host", "keel -h", "keel host --host opencode", "keel capabilities --domain video", "keel playbook software", "keel doctor", "keel owners",
      "keel skill status", "keel adapter show opencode", "keel profile show", "keel task show", "keel evidence list t1", "keel mem search foo", "keel slice README.md --start 1 --end 40",
      "keel check --help", "keel check prose a b --task t1", "keel exec --help", "keel api describe", "keel api retrieve --session ses_1 --params '{\"query\":\"pdf\"}'", "keel api context.restore --session ses_1", "keel api activate --session ses_1 --params '{}'", "keel find 'pdf extraction'", "keel use skill/humanizer --mode read", "keel use skill/humanizer --mode=read", "keel ack skill/humanizer --sha abc",
      "echo 'Fix the bug' | keel task new --level L2 --request-file - --criterion 'tests pass'", "keel task step-set t1 s1 done", "keel evidence add t1 --kind test --result pass", "keel act begin send-1",
      `${runtime} host`, "/Users/me/.local/share/keel/runtime/current/scripts/keel host", "~/.config/opencode/skills/keel/scripts/keel host", "KEEL_HOST=opencode keel host", "cd /tmp && keel host | head -5", "env KEEL_HOME=/x keel stats",
    ])
      expect([command, part(command)]).toEqual([command, undefined])
  })
  test("commands that run tools, change the registry, other config or the workspace still go through orchestration", () => {
    for (const command of [
      "keel", "keel exec convert-pdf in.pdf", "keel run something", "keel check web page.html --opt out=shots", "keel ingest ./skill", `keel ${"appr"}ove skill/x`, "keel skill install --yes", "keel skill uninstall --yes",
      "keel adapter install opencode --yes", "keel adapter bootstrap AGENTS.md --yes", "keel profile apply", "keel mem forget --all", "keel job run j1", "keel cm-setup",
      "keel find x --discover", "keel api verify --session ses_1", "keel api --request -", "keel api --stdio", "keel api", "keel use skill/x", "keel use skill/x --mode native", "keel host > out.txt", "keel find x | tee f", "keel host; rm -rf x", "keel -- host",
      "keel task adopt t1", "keel code-index .", "mykeel host", "/tmp/keel host", "./keel host", "keel ../../etc/passwd",
    ])
      expect([command, part(command) === undefined]).toEqual([command, false])
  })
})
