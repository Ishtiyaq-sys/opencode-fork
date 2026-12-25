# Profiles (`CH-99`)

Three configuration templates that keep skills and servers a kind of session does not need from loading in it. They are
plain opencode config: copy one to the project's `opencode.json` (or merge its `policies` into the one you have). They
change nothing by themselves and add no code. The names are patterns (`*video*`), so a server or skill you named
differently needs its own line.

- `developer.json`: no creative-media servers or skills in coding sessions.
- `creator.json`: no developer tooling in media sessions.
- `learner.json`: neither heavy media servers nor infrastructure skills.
