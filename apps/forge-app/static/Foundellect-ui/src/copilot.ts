export const copilot = {
  type: "forge" as const,
  agentKey: "founder-copilot",
  agentName: "Foundellect Founder Copilot"
};

export function questionFor(target:string, question:string) {
  const trimmed = question.trim();
  if (!trimmed || trimmed.length > 500) throw new Error("Enter a question of up to 500 characters.");
  return {
    ...copilot,
    prompt:`Review Jira ${target.includes("-") ? "issue" : "project"} ${target}. ` +
      `Use project-health-review. Cite each dependency's exact returned key and source. If the key is absent, cite only its numeric Jira ID. ` +
      `Explain possible launch impact and what remains unknown.\nFounder question: ${trimmed}`
  };
}
