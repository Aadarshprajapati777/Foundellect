import {invokeRemote as call} from "@forge/api";

// Never log a query string, Forge token, response body or user-provided content.
export class RemoteError extends Error {}
export async function invokeRemote(...args:Parameters<typeof call>) {
  const [key,options] = args;
  const operation = options.path.split("?")[0].replace(/[0-9a-f-]{36}/gi,"{id}");
  let response;
  try {
    response = await call(key,{...options,headers:{...options.headers,Accept:"application/json",
      "ngrok-skip-browser-warning":"true"}});
  } catch {
    console.warn(JSON.stringify({operation, failure:"transport"}));
    throw new RemoteError("Forge could not reach the backend. Check the deployed HTTPS remote and tunnel.");
  }
  const status = response.status;
  if (!response.ok) {
    const request = response.headers.get("x-request-id");
    console.warn(JSON.stringify({operation,status,request}));
    if (status === 401) throw new RemoteError("The backend rejected Forge authentication. Check the app and environment IDs.");
    if (status === 429) throw new RemoteError("The service is rate limited. Wait before refreshing.");
    if (status >= 500 || (status===404 && !request)) {
      throw new RemoteError(request
        ? "The backend is unavailable. Check storage, Forge verification and provider settings."
        : "The remote did not answer. Check the HTTPS tunnel and deployed backend URL.");
    }
  }
  if (response.ok && !response.headers.get("content-type")?.includes("application/json")) {
    throw new RemoteError("The remote returned a web page instead of API data. Check the deployed remote URL.");
  }
  return response;
}

