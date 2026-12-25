# Frontend, UI/UX (`frontend`)

Static snapshot. Live provider status: `keel playbook frontend` or `keel capabilities --domain frontend`.

## Procedure
1. Pick ONE visual-system owner (`keel use`), brief with audience, tone, constraints before coding.
2. Build; render at 375/768/1280 (`keel check web`); open the screenshots and critique against the brief.
3. Fix at most 3 rounds. Floor (blocking): console errors 0, no horizontal overflow, alt/labels/lang/title present, contrast OK.
4. Original over generic: vary palette/typography across projects; no purple-gradient/emoji-icon defaults.

## Providers
- `skill/impeccable`: visual-system OWNER (default)
- `skill/design-taste-frontend`: alternative OWNER (never both)
- `skill/frontend-design`: fallback OWNER
- `skill/ui-ux-pro-max`: supporting data: palettes, fonts, patterns
- `skill/web-artifacts-builder`: single-file React artifacts
- `skill/vercel-react-best-practices`: react performance rules (if licensed copy present)
- `cli/playwright-cli`: interactive render/test
- `recipe/chrome-screenshot`: headless screenshots

## Verify with
`keel check web`, a11y (via web), `keel check image`

## Needs the user's go-ahead
publishing/deploying, third-party embeds that call external services
