// Isolated Miniflare test entrypoint. Never part of the application Worker.
import { handleApi } from "../lib/server";
const worker = {
  fetch(request: Request, env: Cloudflare.Env) {
    const id = request.headers.get("x-test-user");
    return handleApi(request, id ? { id, name: id } : null, env);
  },
};
export default worker;
