#!/usr/bin/env python3
"""DaVinci Resolve bridge: one JSON object per call, so a shell tool can drive a running Resolve.

  resolve-bridge.py status                         Resolve version, current project and timeline
  resolve-bridge.py projects                       projects in the current folder
  resolve-bridge.py timeline                       current timeline: name, start and end frame, track counts
  resolve-bridge.py markers                        markers on the current timeline
  resolve-bridge.py add-marker FRAME COLOR NAME [NOTE]
  resolve-bridge.py import FILE [FILE ...]         import media into the media pool
  resolve-bridge.py render PRESET OUT_DIR NAME     queue one render job (does not start it)
  resolve-bridge.py render-start                   start every queued job; prints the job ids
  resolve-bridge.py render-status                  jobs and whether a render is running

Resolve must be running with external scripting enabled (Preferences > System > General). The scripting module is found at
$RESOLVE_SCRIPT_API/Modules (default /opt/resolve/Developer/Scripting on Linux). A command that changes the project says so
in its output; nothing is saved or deleted unless the command is one of the above. Output and errors are JSON on stdout.
"""
import importlib
import json
import os
import sys


def load_resolve():
    api = os.environ.get("RESOLVE_SCRIPT_API", "/opt/resolve/Developer/Scripting")
    sys.path.insert(0, os.path.join(api, "Modules"))
    try:
        module = importlib.import_module("DaVinciResolveScript")
    except ImportError as error:
        raise SystemExit(fail(f"cannot import DaVinciResolveScript from {api}/Modules ({error}); set RESOLVE_SCRIPT_API"))
    resolve = module.scriptapp("Resolve")
    if resolve is None:
        raise SystemExit(fail("Resolve is not running, or external scripting is off (Preferences > System > General)"))
    return resolve


def fail(message):
    print(json.dumps({"ok": False, "error": message}))
    return 1


def project_of(resolve):
    project = resolve.GetProjectManager().GetCurrentProject()
    if project is None:
        raise SystemExit(fail("no project is open"))
    return project


def timeline_of(resolve):
    timeline = project_of(resolve).GetCurrentTimeline()
    if timeline is None:
        raise SystemExit(fail("no timeline is open"))
    return timeline


def run(resolve, command, args):
    if command == "status":
        project = resolve.GetProjectManager().GetCurrentProject()
        timeline = project.GetCurrentTimeline() if project else None
        return {
            "version": resolve.GetVersionString(),
            "project": project.GetName() if project else None,
            "timeline": timeline.GetName() if timeline else None,
        }
    if command == "projects":
        return {"projects": list(resolve.GetProjectManager().GetProjectListInCurrentFolder())}
    if command == "timeline":
        timeline = timeline_of(resolve)
        return {
            "name": timeline.GetName(),
            "start": timeline.GetStartFrame(),
            "end": timeline.GetEndFrame(),
            "video_tracks": timeline.GetTrackCount("video"),
            "audio_tracks": timeline.GetTrackCount("audio"),
        }
    if command == "markers":
        markers = timeline_of(resolve).GetMarkers() or {}
        return {"markers": [{"frame": frame, **info} for frame, info in sorted(markers.items())]}
    if command == "add-marker":
        if len(args) < 3:
            raise SystemExit(fail("usage: add-marker FRAME COLOR NAME [NOTE]"))
        frame, color, name = int(args[0]), args[1], args[2]
        note = args[3] if len(args) > 3 else ""
        added = timeline_of(resolve).AddMarker(frame, color, name, note, 1)
        return {"changed": True, "added": bool(added)}
    if command == "import":
        if not args:
            raise SystemExit(fail("usage: import FILE [FILE ...]"))
        missing = [path for path in args if not os.path.exists(path)]
        if missing:
            raise SystemExit(fail(f"files not found: {missing}"))
        items = project_of(resolve).GetMediaPool().ImportMedia([os.path.abspath(path) for path in args])
        return {"changed": True, "imported": len(items or [])}
    if command == "render":
        if len(args) != 3:
            raise SystemExit(fail("usage: render PRESET OUT_DIR NAME"))
        preset, out_dir, name = args
        project = project_of(resolve)
        if not project.LoadRenderPreset(preset):
            raise SystemExit(fail(f"no render preset named {preset}"))
        project.SetRenderSettings({"TargetDir": os.path.abspath(out_dir), "CustomName": name})
        job = project.AddRenderJob()
        if not job:
            raise SystemExit(fail("Resolve refused the render job"))
        return {"changed": True, "queued": job}
    if command == "render-start":
        project = project_of(resolve)
        jobs = [job["JobId"] for job in project.GetRenderJobList()]
        started = project.StartRendering(*jobs) if jobs else False
        return {"changed": True, "jobs": jobs, "started": bool(started)}
    if command == "render-status":
        project = project_of(resolve)
        return {"rendering": bool(project.IsRenderingInProgress()), "jobs": project.GetRenderJobList()}
    raise SystemExit(fail(f"unknown command {command}; see --help"))


def main(argv):
    if len(argv) < 2 or argv[1] in ("-h", "--help"):
        print(__doc__)
        return 0
    result = run(load_resolve(), argv[1], argv[2:])
    print(json.dumps({"ok": True, **result}, default=str))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
