# DubRoom

Record a new voice track for a movie scene in your browser, on your own or with up to seven friends. Pick a script, rehearse against the video, record as many takes as you like and choose which ones go into the final mix.

**Start with the [three-minute demo](DEMO.md)** to try a four-line solo dub. You can also explore all six starter scenes and rehearse without a microphone or an account.

English is the default for the interface and starter scripts. You can switch to Ukrainian in the language menu. The browser remembers your choice. Each room keeps the script in the language selected when the room was created.

## Run locally

Use Node.js 22.13 or later and npm. From a fresh clone, install dependencies and build once to generate the local Worker configuration.

```sh
npm ci
npm run build
```

Initialize an empty local D1 database by running both migrations in order. Apply each migration only once.

```sh
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0000_sweet_true_believers.sql
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0001_nosy_ultimates.sql
```

Start the development server. On subsequent runs, this is the only command you need.

```sh
npm run dev
```

Create a **Web application** client in [Google Auth Platform](https://console.cloud.google.com/auth/clients). Add `http://localhost` and `http://localhost:5173` as authorized JavaScript origins. The Google button uses popup mode and needs no redirect URI or client secret.

Set `GOOGLE_CLIENT_ID` in the ignored .dev.vars file and generate a random `SESSION_SECRET` with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Restart the dev server. Open [the workshop](http://localhost:5173/) and choose **Sign in**. Use two browser profiles for two performers.

Local Worker data lives in `.wrangler/state`. The browser stores backup takes in IndexedDB, so use the same browser profile to recover an interrupted upload. Fresh clones use the portable execution profile. Sites can also configure a managed Linux environment.

## What you can do

- **Find and rehearse a scene.** Search by film, title, character or dialogue. Filter scenes, bookmark favorites and resume unfinished sessions. Select a line to loop it with synchronized subtitles.
- **Write a script.** Drop in a clip, create characters and adjust timing on the timeline. Split or merge lines, import SRT or WebVTT, export SRT and add a background track. The editor supports undo, redo and unsaved change warnings. Editing a starter scene creates a private copy. Existing rooms keep their own scripts.
- **Direct a room.** Share an invitation link, assign roles manually or balance the workload automatically. Participants can chat and mark themselves ready. The host can lock entry. If the host disconnects, another participant takes over.
- **Record together.** Work line by line, improvise, record a synchronized live take or try a blind script. Check your microphone level, follow the countdown and compare takes before approving a performance.
- **Mix and export.** Web Audio balances levels and places the selected takes at their script timestamps. Preview the mix, download a WAV or create a video. If the final upload fails, keep the tab open and the takes unchanged to retry without encoding again.
- **Host a premiere.** Start playback together, download the result or save it privately, by link or publicly. The community feed supports likes, comments, remixes and reports.
- **Explore with WebMCP.** Connected tools can search the catalog and open scene previews. DubRoom validates their arguments.

Publishing another participant’s voice requires their consent in the room. If they withdraw consent, public and unlisted dubs from that room containing their performance become private. People who already downloaded a copy keep it.

## Verification

```sh
npm run check
```

This runs TypeScript checks, API integration tests, catalog and editor tests, a production build and deployment artifact checks. On Windows, stop any local `npm start` process using `dist` before rebuilding.

The integration suite uses isolated D1 and R2 instances, synthetic participants and generated WAV audio. It covers access control, invitations, roles, upload retries, versioning, publication consent, media ranges, chat and subtitles. The test Worker stays out of the application bundle.

Two additional checks exercise the running app.

- With the development server on port 5173, run `npm run test:limits` to verify that both upload routes accept a 25 MiB multipart request and reach authentication.
- To test MediaRecorder, Web Audio and IndexedDB with synthetic audio and canvas video, temporarily create `app/media-check/page.tsx` containing `export { default } from "../../tests/media-harness";`. Sign in locally and visit [/media-check](http://localhost:5173/media-check). This creates a local test room. Remove the temporary page before building for production.

## Optional transcription

The editor can transcribe an uploaded clip on the server through the OpenAI Audio API. Set `OPENAI_API_KEY` as a hosting secret or put it in an untracked local `.dev.vars` file. Manual editing and subtitle imports work without a key.

DubRoom caches the transcript for each file. Assign characters in the editor after importing the transcript. The automated checks do not exercise paid transcription.

## Publish to Cloudflare

The production Worker serves [dubroom.borovail.com](https://dubroom.borovail.com). Its bindings and custom domain are defined in [deploy/wrangler.jsonc](deploy/wrangler.jsonc). The generated dist/server/wrangler.json contains local placeholders. Use the scripts below for production.

### Contributors

Save unfinished work on a feature branch before updating. Merge origin/main into your branch, resolve any conflicts, run npm ci and npm run check, and submit your changes for review. A Git push alone does not publish the site. No Cloudflare login is needed for local checks.

### Release from a clean main branch

Use Node.js 22.13 or newer. The person deploying needs access to the configured Cloudflare account, including Workers, D1 and the domain. Run npx wrangler login once if needed. Never share login tokens or .dev.vars.

```sh
git switch main
git pull --ff-only origin main
npm ci
npm run deploy
```

The deploy command publishes the current working tree, including uncommitted source changes. It runs tests, builds Vinext, checks the Worker package, applies pending remote D1 migrations and publishes the Worker and assets. Run npm run deploy:check to stop before remote changes. Keep applied SQL files intact and add new backward-compatible migrations under drizzle/. A rollback of Worker code does not revert database changes.

Google sign-in uses a public client ID and a separate production SESSION_SECRET stored in Cloudflare. Keep the existing secret on routine deployments. If provisioning a new Worker, register its exact HTTPS origin in Google Auth Platform and supply a new random session secret on first upload via Wrangler's --secrets-file. Never put secrets in the config. OPENAI_API_KEY is optional.

After publishing, verify sign-in, a room invitation, recording, and playback over HTTPS.

## Limits and release status

- Clips can be up to 120 seconds and 25 MB. Each audio take can be up to 10 MB. Storage is limited to 500 MB per profile.
- WebCodecs uses the source frame timestamps to produce MP4 (H.264/AAC) or WebM (VP8/Opus), depending on browser support. The real-time MediaRecorder fallback requires a visible tab.
- Rooms poll the server every 2.5 seconds and use a scheduled start. Timing can vary across devices. There is no live WebRTC voice chat.
- The browser downloads each selected starter clip in full for accurate seeking. User uploads support HTTP range requests. Rooms and server-side saves require a connection.
- There is no automatic voice isolation, voice cloning, AI performance scoring, billing, ranking or moderation dashboard. Reports are stored for manual review.
- This is an early release for a university demo. Anyone with the URL can visit the workshop. Wider distribution requires moderation, retention and deletion policies, cost controls, load testing and a review of site access.

## Code map

| Area | Files |
| --- | --- |
| Workshop, navigation, library and community | [dubroom.tsx](components/dubroom.tsx) |
| Uploads and script editing | [template-editor.tsx](components/template-editor.tsx) |
| Rooms, recording and premieres | [room.tsx](components/room.tsx) |
| Rehearsal and buffering | [script-preview.tsx](components/script-preview.tsx), [clip.ts](lib/clip.ts) |
| Mixing, video export and local backups | [audio.ts](lib/audio.ts), [video-export.ts](lib/video-export.ts) |
| Language preferences and starter scripts | [language.ts](lib/language.ts), [scenes.ts](lib/scenes.ts), [starter-language.ts](lib/starter-language.ts) |
| API, permissions, storage and transcription | [server.ts](lib/server.ts) |
| Database and migrations | [schema.ts](db/schema.ts), [drizzle](drizzle/) |
| Integration and browser checks | [tests](tests/) |

## Film credits

Clips and artwork © Blender Foundation, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). The excerpts were trimmed and converted to MP4 and WebP. DubRoom supplies original English and Ukrainian scripts. Credits appear in the preview and exported video. Uploaders must confirm they have rights to their material.

| Film | Clip IDs | Original timestamps |
| --- | --- | --- |
| [Big Buck Bunny](https://peach.blender.org/about/) | bunny, bunny-solo | 02:10–02:34, 01:00–01:20 |
| [Sintel](https://durian.blender.org/sharing/) | sintel, sintel-night | 02:50–03:20, 01:50–02:18 |
| [Tears of Steel](https://mango.blender.org/sharing/) | steel, steel-fast | 02:45–03:21, 01:20–01:50 |

`steel-v1.mp4` preserves the earlier 00:50–01:26 excerpt for existing recordings. The workshop hero image comes from the [Sintel gallery](https://studio.blender.org/projects/sintel/).
