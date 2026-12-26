// Resolve only visitor-facing fields against the version used at submission.
// Mail, Admin and new HQ deliveries need the original multiline text beyond
// the bounded lead.presentation preview.
import { type FormsDomainServices, FormsError, type LeadRecord } from "@pcms/forms";

interface Answer {
  key: string;
  label: string;
  value: string | boolean;
}

function answer(
  key: string,
  field: { label: string; options?: readonly { value: string; label: string }[] },
  raw: unknown,
): Answer[] {
  if (typeof raw === "boolean") return [{ key, label: field.label, value: raw }];
  const value = (Array.isArray(raw) ? raw : [raw])
    .flatMap((item) => {
      if (typeof item !== "string" && typeof item !== "number") return [];
      return [field.options?.find((option) => option.value === item)?.label ?? String(item)];
    })
    .join(", ")
    .trim();
  return value ? [{ key, label: field.label, value }] : [];
}

// Only omit the field actually mapped to a contact shown above the answers.
// Other fields may legitimately have exactly the same value.
function withoutContacts(
  answers: Answer[],
  lead: LeadRecord,
  policy?: { name_from?: string; email_from?: string; phone_from?: string },
) {
  return answers.filter(
    ({ key, value }) =>
      !(key === policy?.name_from && value === lead.name) &&
      !(key === policy?.email_from && value === lead.email) &&
      !(key === policy?.phone_from && value === lead.phone),
  );
}

export async function readLeadDetails(
  domain: FormsDomainServices,
  lead: LeadRecord,
  target: "display" | "hq" = "display",
) {
  // The header (including the quiz outcome) was frozen at submission. The
  // current definition title can change between HQ attempts. HQ also needs
  // the contact answers in their original positions in the message.
  const hq = target === "hq";
  const header = hq ? lead.presentation.split("\n", 1)[0] || lead.source_type : "";
  try {
    if (lead.source_type === "FORM_SUBMISSION") {
      const record = await domain.submissions.getSubmission(lead.source_id);
      if (record.anonymized_at !== null) return null;
      const version = await domain.definitions.getVersion(
        record.form_definition_id,
        record.form_schema_version,
      );
      const title = hq
        ? header
        : (await domain.definitions.getDefinition(record.form_definition_id)).title;
      let path: string | null = null;
      if (record.source_url_snapshot) {
        try {
          const url = new URL(record.source_url_snapshot, "https://pcms.invalid");
          if (url.protocol === "https:" || url.protocol === "http:") path = url.pathname;
        } catch {
          // Never substitute an untrusted raw URL, query or fragment.
        }
      }
      return {
        title,
        path,
        answers: withoutContacts(
          version.fields.flatMap((field) =>
            field.type === "hidden_controlled"
              ? []
              : answer(field.key, field, record.payload[field.key]),
          ),
          lead,
          hq ? undefined : version.settings.lead_policy,
        ),
      };
    }
    const run = await domain.runs.getRun(lead.source_id);
    if (run.anonymized_at !== null) return null;
    const version = await domain.quizzes.getVersion(
      run.quiz_definition_id,
      run.quiz_schema_version,
    );
    const values = new Map(
      (await domain.runs.listAnswers(run.id)).map((item) => [item.question_id, item.value]),
    );
    return {
      title: hq ? header : version.title,
      outcome:
        version.outcomes.find((option) => option.id === run.outcome_id)?.title ?? run.outcome_id,
      score: run.score,
      answers: withoutContacts(
        version.steps.flatMap((step) =>
          step.questions.flatMap((question) =>
            answer(question.id, question, values.get(question.id)),
          ),
        ),
        lead,
        hq ? undefined : version.settings.lead_policy,
      ),
    };
  } catch (error) {
    // An older lead can outlive its original submission or schema.
    if (error instanceof FormsError && error.code.endsWith("_NOT_FOUND")) return null;
    throw error;
  }
}

/** Execution only. No second copy of the answers in the delivery queue. */
export async function readHqInitialMessage(domain: FormsDomainServices, lead: LeadRecord) {
  const details = await readLeadDetails(domain, lead, "hq");
  if (!details) return null;
  const lines = [details.title];
  for (const { label, value } of details.answers) {
    const formatted = typeof value === "boolean" ? (value ? "yes" : "no") : value;
    lines.push(`${label}: ${formatted}`);
  }
  if (details.path) lines.push(`Source: ${details.path}`);
  return lines.join("\n");
}
