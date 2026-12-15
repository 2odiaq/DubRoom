declare namespace Cloudflare {
  interface Env {
    GOOGLE_CLIENT_ID?: string;
    SESSION_SECRET?: string;
    DB?: D1Database;
    BUCKET?: R2Bucket;
    OPENAI_API_KEY?: string;
  }
}
