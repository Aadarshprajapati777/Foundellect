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
      `Use project-health-review and cite the Jira and Teamwork Graph evidence. ` +
      `Explain possible launch impact and what remains unknown.\nFounder question: ${trimmed}`
  };
}
