# Writing & humanization (`writing`)

Static snapshot. Live provider status: `keel playbook writing` or `keel capabilities --domain writing`.

## Procedure
1. Default prose rules live in the kernel; invoke the humanizer skill for long-form or when asked.
2. When EDITING: run `keel check prose BEFORE AFTER` and `keel check added_claims BEFORE AFTER`; fix every flag.
3. Never change code, JSON, quotes, citations, numbers; never claim human authorship.

## Providers
- `skill/humanizer`: full pattern-based rewrite (long-form / explicit request)
- `skill/no-ai-slop`: lighter pattern list
- `validator/prose`: preservation of facts
- `keel check added_claims`: detect claims not in the source

## Verify with
`keel check prose`, `keel check added_claims`, `keel check prose_style`
