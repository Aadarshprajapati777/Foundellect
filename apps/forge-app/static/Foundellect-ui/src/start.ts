import { withDeadline } from "./deadline";

// Forge bridge initialization can fail before React mounts.
withDeadline(import("./main"), 15000).catch(() => {
  const status = document.querySelector("#root > [role=status]");
  if (status) status.textContent = "Foundellect could not start. Open it from Jira's Apps menu and check for a consent prompt.";
});
