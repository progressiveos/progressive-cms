import { t } from "../i18n/index.js";

const sections: Readonly<Record<string, { key: string; related: readonly string[] }>> = {
  "": { key: "overview", related: ["content", "publication"] },
  content: { key: "content", related: ["media", "navigation", "publication"] },
  media: { key: "media", related: ["content"] },
  navigation: { key: "navigation", related: ["content", "publication"] },
  publication: { key: "publication", related: ["content", "navigation"] },
  search: { key: "search", related: ["content", "system"] },
  integrations: { key: "integrations", related: ["interactions/forms", "interactions/leads"] },
  payments: { key: "payments", related: ["extensions", "audit"] },
  "interactions/privacy": {
    key: "privacy",
    related: ["interactions/submissions", "interactions/quiz-runs", "interactions/leads", "audit"],
  },
  "interactions/forms": {
    key: "forms",
    related: ["content", "interactions/submissions", "integrations"],
  },
  "interactions/quizzes": { key: "quizzes", related: ["content", "interactions/quiz-runs"] },
  "interactions/submissions": {
    key: "submissions",
    related: ["interactions/forms", "interactions/leads"],
  },
  "interactions/quiz-runs": { key: "quiz_runs", related: ["interactions/quizzes"] },
  "interactions/leads": { key: "leads", related: ["interactions/submissions", "integrations"] },
  theme: { key: "theme", related: ["content", "settings"] },
  users: { key: "users", related: ["audit"] },
  analytics: { key: "analytics", related: ["settings"] },
  notifications: { key: "notifications", related: ["integrations"] },
  settings: { key: "settings", related: ["theme", "navigation"] },
  skills: { key: "skills", related: ["extensions"] },
  audit: { key: "audit", related: ["users", "system"] },
  system: { key: "system", related: ["audit", "extensions"] },
  extensions: { key: "extensions", related: ["skills"] },
  maintenance: { key: "maintenance", related: ["system"] },
};

export function sectionHelpFor(path: string) {
  const segments = path.split("/").filter(Boolean);
  for (let end = segments.length; end >= (segments.length === 0 ? 0 : 1); end--) {
    const key = segments.slice(0, end).join("/");
    const section = Object.hasOwn(sections, key) ? sections[key] : undefined;
    if (section !== undefined)
      return { text: t(`section_help.${section.key}`), related: section.related };
  }
  return null;
}
