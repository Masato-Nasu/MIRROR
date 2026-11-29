export function discoverAI(options: RequestInit, config: {consent?:string[], loadPolicy: (signal?: AbortSignal)=>Promise<Response>}): Promise<Response | {
  available: Set<string>;
  previousProfile(id:string,prefix:string):string | undefined;
  resolve(profile:string): Promise<{model:string}>;
  generate(operation:string, model:string, options:RequestInit):Promise<Response>;
}>;
export function readConsent(request:Request):string[];
