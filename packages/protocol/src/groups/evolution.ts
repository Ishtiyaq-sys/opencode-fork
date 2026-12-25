import { Evolution } from "@opencode/schema/evolution"
import { Location } from "@opencode/schema/location"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { InvalidRequestError } from "../errors.js"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."
const tagged = { transform: (operation: Record<string, unknown>) => ({ ...operation, tags: ["experimental"] }) }
const annotate = (identifier: string, summary: string, description: string) =>
  OpenApi.annotations({ identifier, summary, description: `${description} ${EXPERIMENTAL}`, ...tagged })

/** `§8.1`–`§8.4`: manually started evolution missions. Opening one grants nothing; authorizing is the person's act. */
export const EvolutionGroup = HttpApiGroup.make("server.evolution")
  .add(
    HttpApiEndpoint.get("evolution.missions", "/api/experimental/evolve/missions", {
      query: LocationQuery,
      success: Location.response(Schema.Array(Evolution.Mission)),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(annotate("experimental.evolution.missions", "List evolution missions", "The location's project's evolution missions, newest first, with contract, status, pins, snapshot and candidate.")),
  )
  .add(
    HttpApiEndpoint.post("evolution.open", "/api/experimental/evolve/mission", {
      query: LocationQuery,
      payload: Evolution.OpenRequest,
      success: Location.response(Evolution.Mission),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.evolution.open",
          "Open an evolution mission",
          "Records an upgrade request as a structured evolution contract and proposes an evolve-three-words branch. Grants no authority.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("evolution.authorize", "/api/experimental/evolve/mission/authorize", {
      query: LocationQuery,
      payload: Evolution.AuthorizeRequest,
      success: Location.response(Evolution.Mission),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.evolution.authorize",
          "Authorize an evolution mission",
          "The person's authorization from the trusted interface: confirm the branch name at the revision shown. Refused for Code Mode and tool requests. Starts the stable snapshot and candidate preparation as a background operation.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("evolution.cancel", "/api/experimental/evolve/mission/cancel", {
      query: LocationQuery,
      payload: Evolution.CancelRequest,
      success: Location.response(Evolution.Mission),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(annotate("experimental.evolution.cancel", "Cancel or quarantine an evolution mission", "Revokes the mission's authority at once and stops its preparation; the worktree is kept.")),
  )
  .add(
    HttpApiEndpoint.post("evolution.start", "/api/experimental/evolve/mission/start", {
      query: LocationQuery,
      payload: Evolution.StartRequest,
      success: Location.response(Evolution.Mission),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.evolution.start",
          "Start or resume candidate development",
          "The person starts (or resumes a blocked) self-development run from the trusted interface. Development also starts by itself once an authorized candidate is ready.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("evolution.steer", "/api/experimental/evolve/mission/steer", {
      query: LocationQuery,
      payload: Evolution.SteerRequest,
      success: Location.response(Evolution.Mission),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.evolution.steer",
          "Steer an evolution mission",
          "Revises the mission's contract (requirements, constraints, acceptance criteria) from the trusted interface. Evidence the change affects is invalidated and the run continues on the new revision.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("evolution.steps", "/api/experimental/evolve/mission/:id/steps", {
      params: { id: Schema.String },
      query: LocationQuery,
      success: Location.response(Schema.Array(Evolution.Step)),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(annotate("experimental.evolution.steps", "List a mission's development steps", "The self-development workflow's steps with status, attempts, summary and the exact commands the trusted engine ran.")),
  )
  .add(
    HttpApiEndpoint.post("evolution.pause", "/api/experimental/evolve/mission/pause", {
      query: LocationQuery,
      payload: Evolution.MissionRequest,
      success: Location.response(Evolution.Mission),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(annotate("experimental.evolution.pause", "Pause candidate development", "Stops the running development and keeps its progress; start resumes it. Trusted interface only.")),
  )
  .add(
    HttpApiEndpoint.post("evolution.reauthorize", "/api/experimental/evolve/mission/reauthorize", {
      query: LocationQuery,
      payload: Evolution.ReauthorizeRequest,
      success: Location.response(Evolution.Mission),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(annotate("experimental.evolution.reauthorize", "Authorize an existing mission again", "Restores authority over a prepared mission after a restart or expiry: the person types its branch name. Trusted interface only.")),
  )
  .add(
    HttpApiEndpoint.post("evolution.launch", "/api/experimental/evolve/mission/launch", {
      query: LocationQuery,
      payload: Evolution.LaunchRequest,
      success: Location.response(Evolution.Mission),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(annotate("experimental.evolution.launch", "Launch the candidate", "Runs the candidate's own CLI in a persistent terminal of the given session, confined to the candidate's folders with only the candidate environment and the credentials the person names. Trusted interface only.")),
  )
  .add(
    HttpApiEndpoint.post("evolution.stopRuntime", "/api/experimental/evolve/mission/runtime/stop", {
      query: LocationQuery,
      payload: Evolution.MissionRequest,
      success: Location.response(Evolution.Mission),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(annotate("experimental.evolution.stopRuntime", "Stop the candidate runtime", "Ends the candidate's terminal. Trusted interface only.")),
  )
  .add(
    HttpApiEndpoint.get("evolution.runtimeStatus", "/api/experimental/evolve/mission/:id/runtime", {
      params: { id: Schema.String },
      query: LocationQuery,
      success: Location.response(Evolution.RuntimeStatus),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(annotate("experimental.evolution.runtimeStatus", "Candidate runtime status", "Whether the launched candidate is running, exited (with its exit code) or gone, with the tail of its newest log.")),
  )
  .add(
    HttpApiEndpoint.post("evolution.run", "/api/experimental/evolve/mission/run", {
      query: LocationQuery,
      payload: Evolution.RunRequest,
      success: Location.response(Evolution.CommandEvidence),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(annotate("experimental.evolution.run", "Run one candidate command", "The accessible alternative to the embedded terminal: runs the candidate CLI once with the given arguments, confined, and returns its output. Trusted interface only.")),
  )
  .add(
    HttpApiEndpoint.post("evolution.build", "/api/experimental/evolve/mission/build", {
      query: LocationQuery,
      payload: Evolution.MissionRequest,
      success: Location.response(Schema.Array(Evolution.CommandEvidence)),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(annotate("experimental.evolution.build", "Build the candidate", "Installs from the lockfile and typechecks the affected packages in the candidate, confined, and returns each command's result. Trusted interface only.")),
  )
  .add(
    HttpApiEndpoint.get("evolution.changes", "/api/experimental/evolve/mission/:id/changes", {
      params: { id: Schema.String },
      query: LocationQuery,
      success: Location.response(Evolution.Changes),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(annotate("experimental.evolution.changes", "Candidate changes", "The candidate's changed files, diff statistics and diff against its base.")),
  )
  .add(
    HttpApiEndpoint.get("evolution.syncPreview", "/api/experimental/evolve/mission/:id/sync", {
      params: { id: Schema.String },
      query: LocationQuery,
      success: Location.response(Evolution.SyncPreview),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(annotate("experimental.evolution.syncPreview", "Preview Reset & Pull Latest", "Current and proposed commit, modified, untracked and conflicting files, incoming changes and what each strategy would keep or discard. Changes nothing.")),
  )
  .add(
    HttpApiEndpoint.post("evolution.sync", "/api/experimental/evolve/mission/sync", {
      query: LocationQuery,
      payload: Evolution.SyncRequest,
      success: Location.response(Evolution.SyncResult),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(annotate("experimental.evolution.sync", "Reset & Pull Latest", "Checkpoints the candidate's work, then resets, merges or rebases the candidate branch onto the stable branch at the previewed commit; a reset needs the branch name typed. Invalidates evidence and restarts development. Trusted interface only.")),
  )
  .add(
    HttpApiEndpoint.get("evolution.checkpoints", "/api/experimental/evolve/mission/:id/checkpoints", {
      params: { id: Schema.String },
      query: LocationQuery,
      success: Location.response(Schema.Array(Evolution.Checkpoint)),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(annotate("experimental.evolution.checkpoints", "Candidate checkpoints", "Saved candidate states, newest first.")),
  )
  .add(
    HttpApiEndpoint.post("evolution.checkpoint", "/api/experimental/evolve/mission/checkpoint", {
      query: LocationQuery,
      payload: Evolution.CheckpointRequest,
      success: Location.response(Evolution.Checkpoint),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(annotate("experimental.evolution.checkpoint", "Save a candidate checkpoint", "Saves the candidate HEAD, uncommitted changes and untracked files. Trusted interface only.")),
  )
  .add(
    HttpApiEndpoint.post("evolution.restore", "/api/experimental/evolve/mission/restore", {
      query: LocationQuery,
      payload: Evolution.RestoreRequest,
      success: Location.response(Evolution.Mission),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(annotate("experimental.evolution.restore", "Restore a candidate checkpoint", "Checkpoints the current state, then restores the chosen one (type the branch name to confirm); evidence is invalidated. Trusted interface only.")),
  )
  .add(
    HttpApiEndpoint.get("evolution.diagnostics", "/api/experimental/evolve/mission/:id/diagnostics", {
      params: { id: Schema.String },
      query: LocationQuery,
      success: Location.response(Schema.Array(Evolution.Diagnostic)),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(annotate("experimental.evolution.diagnostics", "Mission recovery diagnostics", "Checks authority, worktree, Git state, folders, steps, runtime, tools and release state, each with a remedy.")),
  )
  .add(
    HttpApiEndpoint.post("evolution.repair", "/api/experimental/evolve/mission/repair", {
      query: LocationQuery,
      payload: Evolution.MissionRequest,
      success: Location.response(Evolution.Mission),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.evolution.repair",
          "Repair an interrupted candidate",
          "Aborts a merge or rebase an interrupted sync left in progress and returns the candidate worktree to its own branch. Trusted interface only.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("evolution.verify", "/api/experimental/evolve/mission/verify", {
      query: LocationQuery,
      payload: Evolution.MissionRequest,
      success: Location.response(Evolution.Mission),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.evolution.verify",
          "Verify the candidate",
          "Runs the full candidate verification against the candidate as it is now (tests, regression, build, dependencies, terminal, connectivity, protocol, security, sandbox, migration rehearsal, sessions, performance, test integrity, mutation, acceptance, adversarial testing, review) as a background operation. Trusted interface only.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("evolution.verification", "/api/experimental/evolve/mission/:id/verification", {
      params: { id: Schema.String },
      query: LocationQuery,
      success: Location.response(Schema.NullOr(Evolution.VerificationReport)),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(annotate("experimental.evolution.verification", "Latest verification report", "The latest verification report of the mission's candidate, marked fresh while the candidate still has the tree it verified.")),
  )
  .add(
    HttpApiEndpoint.get("evolution.compare", "/api/experimental/evolve/compare/:first/:second", {
      params: { first: Schema.String, second: Schema.String },
      query: LocationQuery,
      success: Location.response(Evolution.CandidateComparison),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(annotate("experimental.evolution.compare", "Compare two candidates", "Two missions' candidates side by side: the latest verification outcome per category, and the files only one or both change.")),
  )
  .add(
    HttpApiEndpoint.get("evolution.releasePreview", "/api/experimental/evolve/mission/:id/release-preview", {
      params: { id: Schema.String },
      query: LocationQuery,
      success: Location.response(Evolution.ReleasePreview),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate("experimental.evolution.releasePreview", "Preview a release", "What approving the candidate would bind: its exact commit and tree, the stable branch and base, the migrations, the changed files, and every reason approval is not possible yet."),
      ),
  )
  .add(
    HttpApiEndpoint.post("evolution.approve", "/api/experimental/evolve/mission/approve", {
      query: LocationQuery,
      payload: Evolution.ApproveRequest,
      success: Location.response(Evolution.Release),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.evolution.approve",
          "Approve and release a candidate",
          "Approves the candidate bound to the commit and stable base the person reviewed (they type the branch name), then the trusted release controller merges it, builds and re-verifies the exact merged commit, waits for a safe point and activates it. Trusted interface only.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("evolution.resumeRelease", "/api/experimental/evolve/release/resume", {
      query: LocationQuery,
      payload: Schema.Struct({ id: Schema.String }),
      success: Location.response(Evolution.Release),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(annotate("experimental.evolution.resumeRelease", "Resume a blocked release", "Resumes a release that waited for a safe point, a clean checkout or the mission's authority. Trusted interface only.")),
  )
  .add(
    HttpApiEndpoint.post("evolution.abandonRelease", "/api/experimental/evolve/release/abandon", {
      query: LocationQuery,
      payload: Schema.Struct({ id: Schema.String }),
      success: Location.response(Evolution.Release),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate("experimental.evolution.abandonRelease", "Abandon a release", "Gives up a release that waits (blocked, or pending a restart) or rolls back an activated one to the last good release. Trusted interface only."),
      ),
  )
  .add(
    HttpApiEndpoint.get("evolution.history", "/api/experimental/evolve/history", {
      query: LocationQuery,
      success: Location.response(Schema.Array(Evolution.HistoryEntry)),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate("experimental.evolution.history", "Release history", "Every retained release, newest first: source commit, build, hashes, provenance, dependencies, protocol and schema versions, configuration, evidence, activations and status, with whether its manifest's seal holds."),
      ),
  )
  .add(
    HttpApiEndpoint.get("evolution.rollbackPreview", "/api/experimental/evolve/release/:id/rollback-preview", {
      params: { id: Schema.String },
      query: LocationQuery,
      success: Location.response(Evolution.RollbackPreview),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate("experimental.evolution.rollbackPreview", "Preview a rollback", "Whether a retained release can run on today's data (every newer migration must only add), which configuration differs, and every reason the rollback is not possible now."),
      ),
  )
  .add(
    HttpApiEndpoint.post("evolution.rollback", "/api/experimental/evolve/rollback", {
      query: LocationQuery,
      payload: Evolution.RollbackRequest,
      success: Location.response(Evolution.Release),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.evolution.rollback",
          "Roll back to a retained release",
          "Returns to a retained release (the person types its id) through the trusted controller: a new commit with the release's tree on the stable branch (history is never rewritten), a safe point, a checkpoint, activation and health checks; the database is never replaced, and configuration is kept unless the person chooses the release's. Trusted interface only.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("evolution.releases", "/api/experimental/evolve/mission/:id/releases", {
      params: { id: Schema.String },
      query: LocationQuery,
      success: Location.response(Schema.Array(Evolution.Release)),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(annotate("experimental.evolution.releases", "Releases of a mission", "The mission's releases, newest first, with their state, gates, blockers, health checks and progress.")),
  )
