import { invoke } from "@forge/bridge";

export async function request<T>(name:string, payload:Record<string,unknown>) {
  const response = await invoke<{data:T}|{error:string}>(name,payload);
  return "body" in response ? response.body : response;
}
