# Documents, spreadsheets, presentations (`documents`)

Static snapshot. Live provider status: `keel playbook documents` or `keel capabilities --domain documents`.

## Procedure
1. Create with the official document skills; ALWAYS render (`keel check doc FILE`) and look at the page images for clipping/overflow.
2. Spreadsheets: formulas preserved and recalculated with 0 error cells (`keel check xlsx`).
3. Numbers in a deck/report must match the source spreadsheet.

## Providers
- `anthropic-skills docx/pdf/pptx/xlsx (native)`: official document skills
- `recipe/pandoc-convert`: conversion
- `recipe/typst-compile`: typeset PDF
- `recipe/pdf-to-png`: page images
- `workflow/document-make-and-render`: create+render
- `workflow/presentation-make-and-render`: decks
- `workflow/spreadsheet-make-and-verify`: xlsx
- `skill/doc-coauthoring`: collaborative drafting

## Verify with
`keel check doc`, `keel check xlsx`, `keel check prose`, `keel check added_claims`

## Needs the user's go-ahead
sending documents to others
