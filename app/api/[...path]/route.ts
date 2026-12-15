import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '@/app/chatgpt-auth';
import {handleApi} from '@/lib/server';
export const dynamic='force-dynamic';
async function handler(request:Request){const auth=await getChatGPTUser();return handleApi(request,auth?{id:auth.userId,name:auth.fullName||auth.email?.split('@')[0]||'Participant'}:null,env);}
export {handler as GET,handler as POST,handler as DELETE};
