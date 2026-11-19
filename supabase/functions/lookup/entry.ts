import { handle } from "./handler";

declare const Deno: { serve(h: (req: Request) => Response | Promise<Response>): void };
Deno.serve(handle);
