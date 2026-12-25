import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, writeFileSync } from "fs"
import os from "os"
import path from "path"

const script = path.resolve(import.meta.dir, "../../../scripts/resolve-bridge.py")

// A stand-in for Resolve's scripting module with the calls the bridge makes. Each bridge call is its own process, so one job is already queued.
const fakeApi = () => {
  const api = mkdtempSync(path.join(os.tmpdir(), "resolve-api-"))
  mkdirSync(path.join(api, "Modules"))
  writeFileSync(
    path.join(api, "Modules", "DaVinciResolveScript.py"),
    `
class Timeline:
    markers = {24: {"color": "Blue", "name": "intro", "note": "", "duration": 1}}
    def GetName(self): return "Main"
    def GetStartFrame(self): return 0
    def GetEndFrame(self): return 240
    def GetTrackCount(self, kind): return 2 if kind == "video" else 1
    def GetMarkers(self): return self.markers
    def AddMarker(self, frame, color, name, note, duration):
        self.markers[frame] = {"color": color, "name": name, "note": note, "duration": duration}
        return True
class Pool:
    def ImportMedia(self, paths): return list(paths)
class Project:
    timeline = Timeline()
    jobs = [{"JobId": "job-1"}]
    def GetName(self): return "Demo"
    def GetCurrentTimeline(self): return self.timeline
    def GetMediaPool(self): return Pool()
    def LoadRenderPreset(self, name): return name == "H.264 Master"
    def SetRenderSettings(self, settings): self.settings = settings; return True
    def AddRenderJob(self):
        self.jobs.append({"JobId": "job-2"}); return "job-2"
    def GetRenderJobList(self): return self.jobs
    def StartRendering(self, *ids): return True
    def IsRenderingInProgress(self): return False
class Manager:
    project = Project()
    def GetCurrentProject(self): return self.project
    def GetProjectListInCurrentFolder(self): return ["Demo", "Other"]
class Resolve:
    manager = Manager()
    def GetVersionString(self): return "19.1"
    def GetProjectManager(self): return self.manager
_resolve = Resolve()
def scriptapp(name): return _resolve if name == "Resolve" else None
`,
  )
  return api
}

const bridge = (api: string, ...args: string[]) => {
  const run = Bun.spawnSync(["python3", "-I", script, ...args], { env: { ...process.env, RESOLVE_SCRIPT_API: api }, stdout: "pipe", stderr: "pipe" })
  return { code: run.exitCode, json: JSON.parse(run.stdout.toString().trim() || "{}") as Record<string, unknown> }
}

test("reads the project, timeline and markers", () => {
  const api = fakeApi()
  expect(bridge(api, "status").json).toMatchObject({ ok: true, version: "19.1", project: "Demo", timeline: "Main" })
  expect(bridge(api, "projects").json.projects).toEqual(["Demo", "Other"])
  expect(bridge(api, "timeline").json).toMatchObject({ name: "Main", end: 240, video_tracks: 2, audio_tracks: 1 })
  expect(bridge(api, "markers").json.markers).toEqual([{ frame: 24, color: "Blue", name: "intro", note: "", duration: 1 }])
})

test("changes are reported as changes, and bad input fails with a JSON error", () => {
  const api = fakeApi()
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), "resolve-media-")), "a.mov")
  writeFileSync(file, "x")
  expect(bridge(api, "add-marker", "48", "Red", "cut").json).toMatchObject({ changed: true, added: true })
  expect(bridge(api, "import", file).json).toMatchObject({ changed: true, imported: 1 })
  expect(bridge(api, "import", "/no/such/file.mov")).toMatchObject({ code: 1, json: { ok: false } })
  expect(bridge(api, "render", "H.264 Master", "/tmp", "out").json).toMatchObject({ changed: true, queued: "job-2" })
  expect(bridge(api, "render", "Nope", "/tmp", "out")).toMatchObject({ code: 1, json: { ok: false } })
  expect(bridge(api, "render-start").json).toMatchObject({ jobs: ["job-1"], started: true })
  expect(bridge(api, "frobnicate")).toMatchObject({ code: 1, json: { ok: false } })
})

test("a missing scripting module says where it looked", () => {
  const empty = mkdtempSync(path.join(os.tmpdir(), "resolve-none-"))
  mkdirSync(path.join(empty, "Modules"))
  const result = bridge(empty, "status")
  expect(result.code).toBe(1)
  expect(String(result.json.error)).toContain("RESOLVE_SCRIPT_API")
})
