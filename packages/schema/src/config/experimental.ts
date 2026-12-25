export * as ConfigExperimental from "./experimental.js"

import { Record, Schema } from "effect"
import { Machine } from "../machine.js"
import { NonNegativeInt, PositiveInt, optional } from "../schema.js"
import { ConfigFlag } from "./flag.js"
import { ConfigModel } from "./model.js"
import { ConfigPolicy } from "./policy.js"

const TierModels = Schema.Struct({
  frontier: ConfigModel.Selection.pipe(optional),
  mid: ConfigModel.Selection.pipe(optional),
  cheap: ConfigModel.Selection.pipe(optional),
})

/** One saved choice of models (`2.5`): a single model, a strong lead with cheap workers, or a local model for offline work. */
export const ModelProfile = Schema.Struct({
  model: ConfigModel.Selection.pipe(optional).annotate({ description: "Default model for new sessions." }),
  tiers: TierModels.pipe(optional).annotate({ description: "Orchestration models: frontier for top leads, mid for deeper leads and verifiers, cheap for workers." }),
  failover: TierModels.pipe(optional).annotate({ description: "Mirror model per tier, used once when a node's execution fails." }),
  fallback_model: Schema.String.pipe(optional).annotate({ description: "Model a failing step switches to, as provider/model or provider/model#variant." }),
}).annotate({ identifier: "ConfigExperimental.ModelProfile" })
export interface ModelProfile extends Schema.Schema.Type<typeof ModelProfile> {}

/** The kinds of work a model can be chosen for. */
export const TASKS = ["plan", "code", "debug", "test", "review", "verify", "research", "write", "chat"] as const
export type Task = (typeof TASKS)[number]
const taskModels = <S extends Schema.Top>(model: S) =>
  Schema.Struct({
    plan: model.pipe(optional),
    code: model.pipe(optional),
    debug: model.pipe(optional),
    test: model.pipe(optional),
    review: model.pipe(optional),
    verify: model.pipe(optional),
    research: model.pipe(optional),
    write: model.pipe(optional),
    chat: model.pipe(optional),
  })
export const TaskModels = taskModels(ConfigModel.Short)
/** `null` takes a rule out. */
export const TaskModelsPatch = taskModels(Schema.NullOr(ConfigModel.Short))

export class Info extends Schema.Class<Info>("ConfigExperimental.Info")({
  portable_shell_scanner: Schema.Boolean.pipe(optional).annotate({
    description: "Deprecated: the built-in shell permission scanner is now always enabled.",
  }),
  codemode_vm: Schema.Boolean.pipe(optional).annotate({
    description: "Deprecated: ignored because Code Mode always runs on the VM.",
  }),
  // Graduated in A2: the features are always on; the keys stay so existing configs still load.
  verify_min: Schema.Boolean.pipe(optional).annotate({ description: "Deprecated: this feature is always on and the setting is ignored." }),
  loop_guard: Schema.Boolean.pipe(optional).annotate({ description: "Deprecated: this feature is always on and the setting is ignored." }),
  policy_point: Schema.Boolean.pipe(optional).annotate({ description: "Deprecated: this feature is always on and the setting is ignored." }),
  quarantine: Schema.Boolean.pipe(optional).annotate({ description: "Deprecated: this feature is always on and the setting is ignored." }),
  skill_pool: Schema.Boolean.pipe(optional).annotate({ description: "Deprecated: this feature is always on and the setting is ignored." }),
  session_tools: Schema.Boolean.pipe(optional).annotate({
    description: "Deprecated: opencode.session.create and opencode.session.prompt are now always available in local sessions.",
  }),
  all_flags: Schema.Boolean.pipe(optional).annotate({
    description:
      "Enable all flags except opt-in-only flags on any build channel, like OPENCODE_FLAGS=all. Per-flag config settings take precedence over all_flags; false leaves the build defaults in effect.",
  }),
  ...Record.map(ConfigFlag.registry, (description, key) =>
    Schema.Boolean.pipe(optional).annotate({
      description:
        ConfigFlag.optInOnly.has(key) || ConfigFlag.localOnly.has(key)
          ? description
          : `${description} Defaults to on in local and dev builds and off in releases.`,
    }),
  ),
  video_generate: Schema.Union([
    Schema.Boolean,
    Schema.Struct({
      model: ConfigModel.Selection.pipe(optional).annotate({
        description:
          "Default model for the generate_video tool when the agent doesn't choose one, as providerID/modelID. Falls back to automatic selection when it isn't available.",
      }),
      duration: Schema.Int.check(Schema.isGreaterThan(0)).pipe(optional).annotate({
        description:
          "Default video length in seconds when the generate_video tool uses the configured model and the agent doesn't set one. Other models keep their own default.",
      }),
    }),
  ])
    .pipe(optional)
    .annotate({
      description:
        "Settings for the generate_video tool, which is offered while a connected provider has a video model.",
    }),
  // The flag also takes settings; an object turns it on.
  budget: Schema.Union([
    Schema.Boolean,
    Schema.Struct({
      session: Schema.Finite.pipe(optional).annotate({ description: "Dollars one session may spend before it is stopped." }),
      chain: Schema.Finite.pipe(optional).annotate({ description: "Dollars one chain of sessions may spend before the running session is stopped." }),
      person_daily: Schema.Finite.pipe(optional).annotate({ description: "Dollars one person may spend in a day, across every session, before the running session is stopped." }),
      tokens: Schema.Struct({
        session: Schema.Finite.pipe(optional).annotate({ description: "Tokens one session may use before it is stopped." }),
        chain: Schema.Finite.pipe(optional).annotate({ description: "Tokens one chain of sessions may use before the running session is stopped." }),
        person_daily: Schema.Finite.pipe(optional).annotate({ description: "Tokens one person may use in a day before the running session is stopped." }),
      })
        .pipe(optional)
        .annotate({ description: "Caps in tokens (input, output and reasoning). Unlike dollar caps they also hold for models with no known price." }),
    }),
  ])
    .pipe(optional)
    .annotate({
      description: `${ConfigFlag.registry.budget} An object turns it on and sets the caps.`,
    }),
  auto_model: Schema.Boolean.pipe(optional).annotate({
    description:
      "Experimental: may change without compatibility guarantees. Let the harness move work to another model or a higher effort by itself: `fallback_model` or another listed model when a quota is used up or a provider keeps failing, orchestration failover and stronger tiers after a failure. Off by default: the model you chose is the only one used, and a step that cannot run on it says so.",
  }),
  task_models: TaskModels.pipe(optional).annotate({
    description:
      "Experimental: may change without compatibility guarantees. The model for each kind of work, as provider/model or provider/model#variant: plan, code, debug, test, review, verify, research, write and chat. Work without a rule uses the conversation's model, and a model picked inside a conversation is kept for it.",
  }),
  fallback_model: Schema.String.pipe(optional).annotate({
    description:
      "Used only with `auto_model` on. A model, as provider/model or provider/model#variant, that a step switches to from its third attempt on, when the first two fail on a provider error, so an outage on one model does not end the session. It goes back to the selected model once a step completes.",
  }),
  model_profiles: Schema.Record(Schema.NonEmptyString, ModelProfile)
    .pipe(optional)
    .annotate({ description: "Experimental: may change without compatibility guarantees. Saved model choices by name; `model_profile` picks the one in use." }),
  model_profile: Schema.String.pipe(optional).annotate({
    description:
      "Experimental: may change without compatibility guarantees. Name of the model profile in use. What it sets wins over `model`, the orchestration tiers and failover, and `fallback_model`; a project's config can pick its own.",
  }),
  default_skills: Schema.Array(Schema.String).pipe(optional).annotate({
    description:
      "Experimental: may change without compatibility guarantees. Skills (by id or name) used by default in every conversation and orchestration worker. A short one is included whole; one over 6,000 characters is offered in a few lines and loaded when its work comes up. Helper agents such as title and compaction are skipped. Needs the skill_isolation flag.",
  }),
  // The flag also takes settings; an object turns it on.
  orchestration: Schema.Union([
    Schema.Boolean,
    Schema.Struct({
      directory: Schema.String.pipe(optional).annotate({
        description:
          "Directory holding AGENT_REGISTRY.tsv and MAP_occupation_task_dwa.tsv. Falls back to OPENCODE_ORCHESTRATION_DIR.",
      }),
      limits: Schema.Struct({
        max_depth: PositiveInt.pipe(optional).annotate({ description: "Deepest delegation hop allowed. Defaults to 4." }),
        max_total_nodes: PositiveInt.pipe(optional).annotate({
          description: "Most worker and lead nodes one run may start; verifiers are not counted. Unlimited by default.",
        }),
        max_total_cost_usd: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0))
          .pipe(optional)
          .annotate({ description: "Dollar ceiling for one run across all its sessions; 0 means no ceiling. Defaults to 0 (usage is still recorded)." }),
        max_branch_cost_usd: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0))
          .pipe(optional)
          .annotate({
            description:
              "Dollar ceiling for one node's own session. A node that crosses it fails as over budget while the rest of the run carries on; 0 means no ceiling. Defaults to 0.",
          }),
        max_total_tokens: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0))
          .pipe(optional)
          .annotate({
            description:
              "Input, output and reasoning token ceiling for one run across all its sessions; 0 means no ceiling. Unlike the dollar ceiling it still fires on routes that report no cost. Defaults to 0.",
          }),
        max_concurrent_nodes: PositiveInt.pipe(optional).annotate({
          description: "Most worker and verifier sessions executing at once in a location. Defaults to 4.",
        }),
        max_delegations_per_lead: PositiveInt.pipe(optional).annotate({
          description:
            "Most delegations one lead may make. Tree-wide node and cost limits still apply. Defaults to 16.",
        }),
        max_continuations: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)).pipe(optional).annotate({
          description:
            "Times a worker that ran out of steps while still changing files is told to continue, without spending one of its attempts; a tree state seen before never earns one. 0 turns it off. Defaults to 12.",
        }),
        node_timeout: Schema.DurationFromString.pipe(optional).annotate({
          description: 'How long one node session may go without progress (no step, token, tool call or tool progress) before it is stopped; a session that keeps working is never cut off by it (default: "60 minutes").',
        }),
      })
        .pipe(optional)
        .annotate({ description: "Tree-wide brakes for one orchestration run." }),
      tiers: TierModels.pipe(optional).annotate({
        description:
          "Model per tier: frontier for top leads, mid for deeper leads and verifiers, cheap for workers. An unset tier uses the caller's model.",
      }),
      failover: TierModels.pipe(optional).annotate({
        description: "Mirror model per tier, used once when a node's execution fails.",
      }),
      context: Schema.Struct({
        mission_chars: PositiveInt.pipe(optional).annotate({
          description: "Longest mission or delegated task accepted. Defaults to 40000.",
        }),
        claim_chars: PositiveInt.pipe(optional).annotate({
          description:
            "Safety ceiling on a node's completion summary, far above what is normally passed on. Defaults to 200000.",
        }),
        fit_tokens: PositiveInt.pipe(optional).annotate({
          description:
            "Text up to this size is passed to the next node whole; longer text is saved to a file and replaced by a summary that names it. Defaults to 15000.",
        }),
        summary_tokens: PositiveInt.pipe(optional).annotate({
          description: "Size a summary aims for when text is over the limit. Defaults to 2000.",
        }),
        snapshot_chars: PositiveInt.pipe(optional).annotate({
          description:
            "Project snapshot size shown whole. A larger ARCH.md appears as an outline with its path, so nothing is lost. Defaults to 60000 (about 15000 tokens).",
        }),
        role_memory_entries: PositiveInt.pipe(optional).annotate({
          description:
            "Role-memory entries shown per node, chosen by relevance to its task; the file keeps every entry. Defaults to 12.",
        }),
        output_lines: PositiveInt.pipe(optional).annotate({
          description:
            "Failure lines of a check's output shown to the worker; the full output is saved and its path is given. Defaults to 60.",
        }),
      })
        .pipe(optional)
        .annotate({ description: "Context budgets. They steer what is shown; nothing is discarded." }),
      dispatch: Schema.Literals(["auto", "balanced", "manual"]).pipe(optional).annotate({
        description:
          'balanced (default): the main agent makes a small edit itself (one or two files, about sixty changed lines) and sends anything larger to orchestration_run. auto: it restates any request that changes files as a mission and sends it to orchestration_run instead of editing itself. manual: only when asked.',
      }),
      plan_first: Schema.Boolean.pipe(optional).annotate({
        description:
          "Workers write a short plan before editing and report whether they followed it. Off by default; run with it on and off to measure whether it helps.",
      }),
      disposable: Schema.Array(Schema.String).pipe(optional).annotate({
        description:
          'Project directories that are throwaway work (experiments, benchmark runs, temp files). Orchestration nodes cannot read or change them and snapshots never list them. Defaults to ["scratch", "evaluations", ".tmp"].',
      }),
      isolate_workers: Schema.Boolean.pipe(optional).annotate({
        description:
          "Run every worker a lead delegates in its own git worktree, merged back only when it passes. Defaults to false.",
      }),
      container_image: Schema.String.pipe(optional).annotate({
        description:
          "Image for workers that run in a container when the risk_isolation flag is on and podman or docker is installed. Defaults to docker.io/oven/bun:1.",
      }),
      redact: Schema.Boolean.pipe(optional).annotate({
        description: "Redact secrets from orchestration node prompts and tool results. Defaults to true.",
      }),
      evolution: Schema.Struct({
        runner: Schema.String.pipe(optional).annotate({
          description:
            "Shell command that solves one vault task inside a harness slot, run with SLOT_DIR, WORKDIR, MISSION and TASK_ID set; it may print COST=<usd>, LOOPS=<n> and BREACHES=<n>. Needed for the blue-versus-green tournament.",
        }),
        checks: Schema.Array(Schema.String).pipe(optional).annotate({
          description: 'Commands that must pass in the green slot before the tournament. Defaults to ["bun typecheck", "bun test"].',
        }),
        watch: Schema.Array(Schema.String).pipe(optional).annotate({
          description: "Packages the tech radar compares against the registry.",
        }),
        merge_into: Schema.String.pipe(optional).annotate({
          description: "A checkout to fast-forward to a promoted release.",
        }),
        auto: Schema.Boolean.pipe(optional).annotate({
          description:
            "Run the background evolution daemon: the supervisor schedules a radar scan daily and after a failed run, and a low-risk proposal is tried in the green slot and promoted if the vault tournament passes. High-risk proposals always wait for a human. Needs runner. Defaults to false.",
        }),
      })
        .pipe(optional)
        .annotate({ description: "Self-upgrade settings for the blue/green supervisor." }),
    }),
  ])
    .pipe(optional)
    .annotate({
      description: `${ConfigFlag.registry.orchestration} Defaults to on in local and dev builds and off in releases. An object turns it on and sets its options.`,
    }),
  // The flag also takes settings; an object turns it on.
  laptop: Schema.Union([
    Schema.Boolean,
    Schema.Struct({
      heartbeat_model: ConfigModel.Selection.pipe(optional).annotate({
        description:
          "Cheap or local model that screens a trigger's output before the laptop model wakes; it answers WAKE or SKIP. Without it every non-empty check wakes the model.",
      }),
      models: Schema.Struct({
        planner: ConfigModel.Selection.pipe(optional).annotate({
          description: "Primary model for planning, complex reasoning, and hard recovery steps (D6, J3).",
        }),
        observer: ConfigModel.Selection.pipe(optional).annotate({
          description: "Cheap or fast model for observation summaries, screen triage, and routine checks (D6).",
        }),
        grounder: ConfigModel.Selection.pipe(optional).annotate({
          description: "Optional visual grounding model used only when accessibility tree and OCR both fail (C6, J3).",
        }),
        grounder_command: Schema.String.pipe(optional).annotate({
          description: "Optional local visual grounder executable/wrapper command (e.g. UI-TARS-1.5-7B) printing JSON boxes (C6, J3).",
        }),
        grounder_endpoint: Schema.String.pipe(optional).annotate({
          description: "OpenAI-compatible address of a local vision model (such as UI-TARS-1.5-7B) that finds an element on a screenshot when its text cannot be read. The screenshot is sent there.",
        }),
        heartbeat: ConfigModel.Selection.pipe(optional).annotate({
          description: "Cheap model screening background triggers (alias/override for heartbeat_model).",
        }),
      })
        .pipe(optional)
        .annotate({ description: "Per-role model selection and routing for laptop mode (D6, J3)." }),
      max_wakes_per_night: PositiveInt.pipe(optional).annotate({
        description: "Most times triggers may wake the model in a rolling 24 hours. Defaults to 6.",
      }),
      gateway: Schema.Struct({
        poll_interval: Schema.DurationFromString.pipe(optional).annotate({
          description: 'How often channels are polled for new messages (default: "5 seconds").',
        }),
        telegram: Schema.Struct({
          token_env: Schema.String.annotate({ description: "Environment variable holding the Telegram bot token." }),
          allowed_chat_ids: Schema.Array(Schema.String).annotate({
            description: "Only these chats may send tasks; every other sender is ignored.",
          }),
          api_base: Schema.String.pipe(optional).annotate({ description: "Override the service URL (self-hosted or test servers)." }),
        }).pipe(optional),
        discord: Schema.Struct({
          token_env: Schema.String,
          channel_id: Schema.String,
          allowed_user_ids: Schema.Array(Schema.String),
          api_base: Schema.String.pipe(optional).annotate({ description: "Override the service URL (self-hosted or test servers)." }),
        }).pipe(optional),
        slack: Schema.Struct({
          token_env: Schema.String,
          channel: Schema.String,
          allowed_user_ids: Schema.Array(Schema.String),
          api_base: Schema.String.pipe(optional).annotate({ description: "Override the service URL (self-hosted or test servers)." }),
        }).pipe(optional),
        signal: Schema.Struct({
          account: Schema.String.annotate({ description: "The Signal number the bot is registered as, in international format." }),
          allowed_numbers: Schema.Array(Schema.String).annotate({ description: "Only these numbers may send tasks." }),
          api_base: Schema.String.annotate({ description: "URL of a signal-cli-rest-api server." }),
        }).pipe(optional),
        whatsapp: Schema.Struct({
          token_env: Schema.String,
          phone_number_id: Schema.String,
          allowed_numbers: Schema.Array(Schema.String),
          verify_token_env: Schema.String.annotate({ description: "Environment variable holding the webhook verify token." }),
          app_secret_env: Schema.String.annotate({
            description: "Environment variable holding the app secret; every webhook body is checked against X-Hub-Signature-256.",
          }),
          webhook_port: PositiveInt.pipe(optional),
          api_base: Schema.String.pipe(optional).annotate({ description: "Override the service URL (self-hosted or test servers)." }),
        }).pipe(optional),
      })
        .pipe(optional)
        .annotate({ description: "Chat channels that can send the laptop tasks and receive approval cards." }),
      screen_memory: Schema.Struct({
        enabled: Schema.Boolean.pipe(optional),
        interval: Schema.DurationFromString.pipe(optional).annotate({ description: 'Capture interval (default: "1 minute").' }),
        retention_days: PositiveInt.pipe(optional).annotate({ description: "Days of screen text kept. Defaults to 7." }),
        audio: Schema.Boolean.pipe(optional).annotate({
          description: "Also transcribe the microphone locally with whisper.cpp (needs voice.whisper_model). Defaults to false.",
        }),
        audio_seconds: PositiveInt.pipe(optional).annotate({ description: "Length of each audio slice. Defaults to 30." }),
      })
        .pipe(optional)
        .annotate({ description: "Opt-in local-only screen and audio memory; nothing leaves the machine." }),
      voice: Schema.Struct({
        whisper_model: Schema.String.pipe(optional).annotate({ description: "Path to a whisper.cpp ggml model." }),
        piper_voice: Schema.String.pipe(optional).annotate({ description: "Path to a Piper voice (.onnx)." }),
        wake_word: Schema.String.pipe(optional).annotate({ description: 'Phrase that starts a spoken command. Defaults to "hey laptop".' }),
        source: Schema.String.pipe(optional).annotate({
          description: "PipeWire/PulseAudio source to listen on (see `pactl list short sources`), for example a headset microphone. Defaults to the system default.",
        }),
      })
        .pipe(optional)
        .annotate({ description: "Local speech models for the voice loop." }),
      handoff: Schema.Struct({
        host: Schema.String.annotate({ description: "SSH destination of the personal server, e.g. me@vps.example." }),
        directory: Schema.String.pipe(optional).annotate({ description: "Remote working directory. Defaults to ~/opencode-handoff." }),
      })
        .pipe(optional)
        .annotate({ description: "Where long tasks go when the laptop lid closes." }),
      profile: Schema.Literals(["workspace", "home-ro", "full"])
        .pipe(optional)
        .annotate({
          description:
            'What the agent\'s apps and shells may reach (G2). "workspace" (default): only allowlists.folders and the workspace folder. "home-ro": read your home except secrets, write only the workspace. "full": broad access; risk pauses stay on. The agent can ask for a wider profile, which always asks you.',
        }),
      system_control: Schema.Boolean.pipe(optional).annotate({
        description:
          "Live control of your real desktop without a sandbox: the laptop agent's shell and the apps it launches run as you, with your session bus, files and network, when no nested workspace is running. The credential-path guard, permission prompts and kill switch stay on. Default: false.",
      }),
      desktop_input: Schema.Boolean.pipe(optional).annotate({
        description:
          "Let the laptop agent click and type on your real desktop (KDE Plasma 6). Each action names one window, asks you first, brings that window to the front and is sent only when it would land there. Terminals, OpenCode itself, code editors, password dialogs and desktop-wide shortcuts stay refused, and nothing runs while you are away. The program that receives the input is not sandboxed. Default: false.",
      }),
      corner_stop: Schema.Boolean.pipe(optional).annotate({
        description: "Pushing the pointer into the top-left corner of the screen stops the laptop agent at once. X11 only; on Wayland use the stop shortcut. Default: false.",
      }),
      budgets: Schema.Struct({
        max_duration: Schema.DurationFromString.pipe(optional).annotate({
          description: 'Wall-clock ceiling for one laptop task (default: "2 hours").',
        }),
        max_steps: PositiveInt.pipe(optional).annotate({
          description: "Maximum steps allowed for one laptop task. Defaults to 100.",
        }),
        max_tokens: NonNegativeInt.pipe(optional).annotate({
          description: "Maximum tokens allowed for one laptop task; 0 means unlimited. Defaults to 2000000.",
        }),
        max_cost_usd: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0))
          .pipe(optional)
          .annotate({
            description: "Dollar ceiling for one laptop task; 0 means unlimited. Defaults to 5.",
          }),
        max_consecutive_failures: PositiveInt.pipe(optional).annotate({
          description: "Stop after this many consecutive failed steps. Defaults to 5.",
        }),
        warn_ratio: Schema.Number.check(Schema.isBetween({ minimum: 0.1, maximum: 0.99 }))
          .pipe(optional)
          .annotate({
            description: "Fraction of a budget limit that emits a soft warning (default: 0.8).",
          }),
      })
        .pipe(optional)
        .annotate({ description: "Per-task time, step, token, cost and failure budgets with soft warnings and hard stops." }),
      quiet_hours: Schema.Struct({
        start: Schema.String.annotate({ description: 'Quiet window start in 24-hour HH:MM local time, e.g. "22:00".' }),
        end: Schema.String.annotate({ description: 'Quiet window end in 24-hour HH:MM local time, e.g. "07:00".' }),
      })
        .pipe(optional)
        .annotate({ description: "Local-time window during which background triggers and non-urgent queued tasks wait." }),
      allowlists: Schema.Struct({
        apps: Schema.Array(Schema.String).pipe(optional).annotate({
          description: "Allowlisted application executables; unlisted apps ask for a scoped temporary grant.",
        }),
        domains: Schema.Array(Schema.String).pipe(optional).annotate({
          description: "Allowlisted browser domains (exact or *.example.com); unlisted domains ask and block if denied.",
        }),
        folders: Schema.Array(Schema.String).pipe(optional).annotate({
          description: "Allowlisted folders for workspace/handoff access; credential directories are always denied.",
        }),
        grant_ttl: Schema.DurationFromString.pipe(optional).annotate({
          description: 'How long a user-approved temporary allowlist grant lasts (default: "15 minutes").',
        }),
      })
        .pipe(optional)
        .annotate({ description: "Default-deny per-app, per-domain and per-folder allowlists with expiring scoped grants (G4)." }),
    }),
  ])
    .pipe(optional)
    .annotate({
      description: `${ConfigFlag.registry.laptop} An object turns it on and sets its options.`,
    }),
  part_rows: Schema.Boolean.pipe(optional).annotate({
    description:
      "Write each assistant part as its own session_part row instead of rewriting the whole message on every event. Defaults to true; set false to fall back to whole-message writes.",
  }),
  image_generate: Schema.Union([
    Schema.Boolean,
    Schema.Struct({
      model: ConfigModel.Selection.pipe(optional).annotate({
        description:
          "Default model for the generate_image tool when the agent doesn't choose one, as providerID/modelID. Falls back to automatic selection when it isn't available.",
      }),
    }),
  ])
    .pipe(optional)
    .annotate({
      description:
        "Settings for the generate_image tool, which is offered while a connected provider has an image model.",
    }),
  subagent_depth: NonNegativeInt.pipe(optional).annotate({
    description: "Maximum subagent nesting depth. Defaults to 2.",
  }),
  subagent_breadth: NonNegativeInt.pipe(optional).annotate({
    description:
      "Maximum background subagents one session may have running at once, so a burst of children cannot flood its context or hit rate limits. Defaults to 16.",
  }),
  command_limits: Schema.Record(Schema.NonEmptyString, NonNegativeInt)
    .pipe(optional)
    .annotate({
      description:
        'How often agents may run a program for one piece of work, by name, such as { "aidetect": 3 }. A further run is refused and the agent goes on with what it has. No limits by default.',
    }),
  location_idle_timeout: Schema.Union([Schema.DurationFromString, Schema.Literal(false)])
    .pipe(optional)
    .annotate({
      description:
        'How long a location can go without session activity before its services are unloaded. Running sessions and background jobs keep a location loaded. Set to false to never unload (default: "60 minutes")',
    }),
  machine_relays: Schema.Union([Schema.Array(Machine.RelayUrl), Schema.Literal(false)])
    .pipe(optional)
    .annotate({
      description:
        "Iroh relay server URLs (`http://` or `https://`) for machine connections. Omit to use n0's public relays, set to `false` or `[]` to disable relays (direct UDP only), or provide one or more custom relay URLs. Changes take effect on server restart.",
    }),
  policies: ConfigPolicy.Info.pipe(Schema.Array, optional).annotate({
    description: "Deprecated: use top-level policies. Ordered policies controlling access to configured resources",
  }),
  capabilities: Schema.Record(Schema.String, Schema.Literals(["auto", "on", "off"]))
    .pipe(optional)
    .annotate({
      description:
        "Capability registry switches by capability id (for example `openscad`, `mcp:github`, `skill:xlsx`, `tool:webfetch`): auto (default; used when healthy), on (preferred), off (never offered, including through fallback, Code Mode or subagents).",
    }),
  capability_fallbacks: Schema.Record(Schema.String, Schema.Array(Schema.String))
    .pipe(optional)
    .annotate({
      description:
        "Fallback ladders by capability id (for example `\"mcp:docs\": [\"mcp:docs-mirror\"]`). An alternative stands by, unseen by the model, while its primary works, and takes over when the primary is off or unhealthy. One that is off, unhealthy or reaches further than the primary is never used.",
    }),
  prompt_improver: Schema.Union([
    Schema.Boolean,
    Schema.Struct({
      enabled: Schema.Boolean.pipe(optional).annotate({
        description: "Turn automatic prompt evaluation on or off without removing the /improve command or skill unless also disabled. Defaults to true.",
      }),
      mode: Schema.Literals(["vague", "always", "off"]).pipe(optional).annotate({
        description: "Evaluation mode: vague (default, evaluates ambiguous prompts), always, or off (/improve still works).",
      }),
      confirm_improved: Schema.Boolean.pipe(optional).annotate({
        description: "Ask before executing an improved prompt instead of proceeding right after rewriting. Defaults to false.",
      }),
      precheck: Schema.Boolean.pipe(optional).annotate({
        description: "Run the zero-cost keyword pre-check to skip clear prompts and hint on short vague ones. Defaults to true.",
      }),
      relevant: Schema.Boolean.pipe(optional).annotate({
        description: "Attach the Likely relevant files, symbols, routes, tests, and importers list. Defaults to true.",
      }),
      relevant_max_files: PositiveInt.pipe(optional).annotate({
        description: "Maximum number of Likely relevant files to attach (1-20). Defaults to 6.",
      }),
      conventions: Schema.Boolean.pipe(optional).annotate({
        description: "Include detected test/lint/typecheck/build commands and rules files in repo context. Defaults to true.",
      }),
      repo_map: Schema.Boolean.pipe(optional).annotate({
        description: "Attach the compact repo map on the first checked prompt and when structure changes. Defaults to true.",
      }),
      repo_map_max_chars: PositiveInt.pipe(optional).annotate({
        description: "Maximum size of the repo map in characters (minimum 300). Defaults to 2500.",
      }),
      nudges: Schema.Union([
        Schema.Boolean,
        Schema.Struct({
          approach: Schema.Boolean.pipe(optional),
          readability: Schema.Boolean.pipe(optional),
          decisions: Schema.Boolean.pipe(optional),
        }),
      ])
        .pipe(optional)
        .annotate({
          description: "Keyword-gated reminders for approach assessment, output readability, and clarifying questions. Defaults to true.",
        }),
      command: Schema.Union([Schema.String, Schema.Literal(false)])
        .pipe(optional)
        .annotate({
          description: 'Name of the rewrite-only command, or false to disable it. Defaults to "improve".',
        }),
      bypass_prefix: Schema.Union([Schema.String, Schema.Literal(false)])
        .pipe(optional)
        .annotate({
          description: 'Prefix that skips prompt evaluation for a single message, or false to disable. Defaults to "*".',
        }),
      skip_subagents: Schema.Boolean.pipe(optional).annotate({
        description: "Skip prompt evaluation in subagent child sessions. Defaults to true.",
      }),
      register_skill: Schema.Boolean.pipe(optional).annotate({
        description: "Register the bundled prompt-improver skill when no custom skill with id prompt-improver exists. Defaults to true.",
      }),
    }),
  ])
    .pipe(optional)
    .annotate({
      description:
        "Built-in prompt improver settings. Enabled by default in vague mode; set false to disable.",
    }),
}) {}
