/// <reference path="../../../markdown.d.ts" />

import examples from "./references/examples.md" with { type: "text" }
import questionPatterns from "./references/question-patterns.md" with { type: "text" }
import repoResearch from "./references/repo-research.md" with { type: "text" }
import researchStrategies from "./references/research-strategies.md" with { type: "text" }
import skillMarkdown from "./SKILL.md" with { type: "text" }

export const skillSource = skillMarkdown

export const skillFiles: Record<string, string> = {
  "references/examples.md": examples,
  "references/question-patterns.md": questionPatterns,
  "references/repo-research.md": repoResearch,
  "references/research-strategies.md": researchStrategies,
}
