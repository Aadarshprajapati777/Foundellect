import { invoke } from "@forge/bridge";
import { withDeadline } from "./deadline";

export async function request<T>(name:string, payload:Record<string,unknown>) {
  const operation = invoke<{data:T}|{error:string}>(name,payload);
  const response = ["readWorkspace","overview","inspect","founderReport","reviewQueue","readChat","memoryFacts","approvalHistory"].includes(name)
    ? await withDeadline(operation,30000) : await operation;
  return "body" in response ? response.body : response;
}
