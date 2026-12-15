import {env} from 'cloudflare:workers';
import { authRoute, sessionUser } from '@/lib/google-auth';
import {handleApi} from '@/lib/server';
export const dynamic='force-dynamic';
async function handler(request: Request) {
  const path = new URL(request.url).pathname;
  if (path.startsWith("/api/auth/")) return authRoute(request, env);
  return handleApi(request, await sessionUser(request, env), env);
}
export {handler as GET,handler as POST,handler as DELETE};
