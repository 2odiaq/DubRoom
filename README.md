# DubRoom

DubRoom is a browser-based studio for dubbing videos on your own or with friends. Pick a scene, assign characters and record the dialogue. DubRoom places each selected take at the right moment in the video, so you can redo a single line without recording the whole scene again.

[**Open DubRoom**](https://dubroom.borovail.com/) · [Three-minute demo](DEMO.md) · [Developer guide](DEVELOPMENT.md)

![DubRoom studio showing separate tracks for the original audio and a recorded take](docs/screenshots/studio.png)

## Try your first dub

[A Monday Morning Monologue](https://dubroom.borovail.com/?scene=bunny-solo) is a 20-second scene with one narrator and four lines. To try it, sign in with Google, put on headphones and allow microphone access.

1. In the scene preview, select the first line and turn on **Loop line**. Practice saying “New day. New opportunities.” in time with the video.
2. Choose **Dub solo**, enable your microphone and read the line after the countdown. Listen back, record another take if needed and approve your favorite.
3. Repeat for the remaining lines, then choose **Preview mix** to hear the full scene.
4. Select **Create video**. Keep the tab visible until the export finishes, then watch the result or download it.

## Bring your own scene

Browse the [scene library](docs/screenshots/library.png) by film, character or dialogue, or upload a clip up to **30 minutes and 1 GB**. In the [script editor](docs/screenshots/editor.png), select a time range on the waveform, assign a character and type the line. If you already have subtitles, import an SRT or WebVTT file and adjust the cues on the timeline.

**Want to keep the music and sound effects?** Add a separate background track without dialogue, aligned with the start of the video. The original soundtrack and any reference vocals are for rehearsal only. Without a background track, the final mix contains just the recorded voices.

## Record with friends

Choose **With friends** and share the room invitation link. The host can assign characters manually or distribute the lines automatically. Participants can chat, check their microphones and mark themselves ready.

| Recording mode | How it works |
| --- | --- |
| **Studio** | Record one line at a time, compare takes and choose the best one. |
| **Improv** | Follow your character’s cues and make up the dialogue. |
| **Live** | Everyone records in one continuous pass through the scene. |
| **Blind read** | Record live with each line revealed just as it comes up. |

Live sessions use a shared countdown. The room has text chat, but it does not carry a live voice call.

## Export and share

Download the audio mix as **WAV** or export the dubbed video as **MP4** or **WebM**, depending on browser support. At the premiere, the host can start playback for everyone in the room.

Save the result privately in **My dubs**, share it with **Anyone with the link**, or publish it to the **Community** feed. Sharing another participant’s voice requires their consent. If they withdraw it, affected shared dubs become private. Previously downloaded copies remain with their recipients.

## Development

The interface uses React and TypeScript. The browser mixes audio with Web Audio and encodes video with WebCodecs and Mediabunny, with a MediaRecorder fallback. A Cloudflare Worker serves the app and API. D1 stores scripts, room state and recording metadata. R2 stores uploaded clips, takes and finished videos.

Use **Node.js 22.13+** and npm. Follow the [local setup guide](DEVELOPMENT.md#run-locally) to install dependencies, initialize local D1 and configure Google sign-in. Once setup is complete, run `npm run dev` and open [localhost:5173](http://localhost:5173/).

- `npm run check` runs type checks, automated tests, the production build and release checks.
- `npm run deploy` publishes to the configured Cloudflare account. See the [deployment guide](DEVELOPMENT.md#publish-to-cloudflare) for access requirements and migration steps.

## Credits

The starter scenes use excerpts from *Big Buck Bunny*, *Sintel* and *Tears of Steel*. Clips and artwork © Blender Foundation, licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). See [film credits](DEVELOPMENT.md#film-credits) for sources and timestamps.
