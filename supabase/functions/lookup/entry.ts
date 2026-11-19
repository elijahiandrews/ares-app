import { handle } from "./handler";

(globalThis as unknown as { Deno: { serve(h: (req: Request) => Response | Promise<Response>): void } }).Deno.serve(handle);
