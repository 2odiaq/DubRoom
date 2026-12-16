# DubRoom in three minutes

> Pick a movie scene and give it a new voice. Each actor records their own lines and chooses a favorite take. DubRoom puts the voices in sync with the film and exports a video you can watch together.

## Before the demo

1. Complete the [local setup](DEVELOPMENT.md#run-locally), run `npm run dev` and open [the library](http://localhost:5173/).
2. Keep **English** selected before creating the room. Choose **Sign in** and use your Google account.
3. Put on headphones, allow microphone access and record a four-second test. Play it back to check the level.
4. Make a backup dub in advance. Save it privately and download the video from the premiere.

One laptop is enough for the solo demo. For a live duet, use two Google accounts in separate browser profiles on the same deployment.

## Walkthrough

| Time | What to show |
| --- | --- |
| 0:00–0:25 | Open [The Dragon Has Something to Say](http://localhost:5173/?scene=sintel). Select the fourth line at 00:15 and turn on **Loop line**. Try “I'm a dragon. Have you seen these claws?” twice with different delivery. |
| 0:25–0:50 | Open [A Monday Morning Monologue](http://localhost:5173/?scene=bunny-solo). Point out the single narrator and four short lines. Choose **Dub solo**. |
| 0:50–1:55 | Select **Enable microphone**. Start recording and read “New day. New opportunities.” after the countdown. Play **My take** and **Play both**. Choose **Re-record**, compare versions using the take selector and approve your favorite. Record and approve the remaining lines. |
| 1:55–2:30 | Choose **Preview mix**, then **Create video**. Keep the tab visible until export finishes. Play the result at the premiere and save it with **Only me** visibility. |
| 2:30–3:00 | Find your recording in **My dubs**. Return to **Library**, open a two-character clip and click **With friends**. Show **Invite friends**, **Assign roles automatically** and the **Recording mode** menu. |

## If something goes wrong

- **No microphone or little time** — Loop one line in the preview and play the private dub you prepared earlier.
- **Video encoding unavailable** — Play the mix and download the WAV.
- **Interrupted take upload** — Reopen the room in the same browser profile and retry the save.
- **Interrupted final video upload** — Keep the tab open, leave the takes unchanged and choose **Retry upload**.
