import type { Scene } from "./types";
// Original URLs and film offsets remain in older room snapshots and templates.
const legacyImages = {
  bunny:
    "https://studio.blender.org/files/public/header/project/85/26/8526e0d9b7829daaf03a650174bebd15.png",
  sintel:
    "https://studio.blender.org/files/public/header/project/c0/91/c091f1c8d6aacd18e0285989b69587d3.png",
  steel:
    "https://studio.blender.org/files/public/header/project/ff/67/ff6786ca1342e226ffb64ddbf6a31e52.png",
};
const legacyFilms = {
  bunny:
    "https://video.blender.org/object-storage/web_videos/bf1f3fb5-b119-4f9f-9930-8e20e892b898-480.mp4",
  sintel:
    "https://video.blender.org/object-storage/web_videos/0eb052d0-fd51-43e6-aa33-ecdbf77a5d40-480.mp4",
  steel:
    "https://video.blender.org/object-storage/web_videos/8533ea43-4271-4a57-9694-e9d0b35e1aa1-480.mp4",
};
const data = [
  [
    "sintel",
    "The Dragon Has Something to Say",
    "Fantasy",
    "Easy",
    30,
    170,
    "sintel",
    "Sintel",
    "https://durian.blender.org/sharing/",
    ["Traveler", "Dragon"],
    [
      "I crossed half the world to find you.",
      "You could've just texted.",
      "You never reply!",
      "I'm a dragon. Have you seen these claws?",
      "So, are we friends?",
      "As long as you don't eat my dinner.",
    ],
  ],
  [
    "bunny",
    "Who Took My Carrot?",
    "Comedy",
    "Easy",
    24,
    130,
    "bunny",
    "Big Buck Bunny",
    "https://peach.blender.org/about/",
    ["Rabbit", "Squirrel", "Bird"],
    [
      "Right. Who took my carrot?",
      "First I've heard of a carrot.",
      "Then what's that behind your back?",
      "It's… an orange umbrella.",
      "Looks like rain.",
      "You two owe me lunch.",
    ],
  ],
  [
    "steel",
    "The Meeting That Went Too Far",
    "Sci-fi",
    "Medium",
    36,
    50,
    "steel",
    "Tears of Steel",
    "https://mango.blender.org/sharing/",
    ["Captain", "Engineer", "Robot"],
    [
      "Team, we've got a little problem.",
      "If it's the printer again, I quit.",
      "Threat detected. Coffee depleted.",
      "Abort mission. Everybody back to base.",
      "Who's going to save the world?",
      "Coffee first. Humanity second.",
    ],
  ],
  [
    "sintel-night",
    "My Friend Knows a Shortcut",
    "Adventure",
    "Medium",
    28,
    110,
    "sintel",
    "Sintel",
    "https://durian.blender.org/sharing/",
    ["Friend", "Skeptic"],
    [
      "I know a shortcut.",
      "You said that three hours ago.",
      "Look at that view!",
      "I'm looking at five percent battery.",
      "At least we'll have a story to tell.",
      "Yeah. To the rescue team.",
    ],
  ],
  [
    "bunny-solo",
    "A Monday Morning Monologue",
    "Comedy",
    "Easy",
    20,
    60,
    "bunny",
    "Big Buck Bunny",
    "https://peach.blender.org/about/",
    ["Narrator"],
    [
      "New day. New opportunities.",
      "Like the opportunity to sleep five more minutes.",
      "They say successful people get up early.",
      "I'll be successful after lunch.",
    ],
  ],
  [
    "steel-fast",
    "Humanity's Final Deadline",
    "Sci-fi",
    "Hard",
    30,
    80,
    "steel",
    "Tears of Steel",
    "https://mango.blender.org/sharing/",
    ["Commander", "Analyst", "Pilot", "AI"],
    [
      "How much time do we have?",
      "The deadline was yesterday.",
      "I asked you to move it!",
      "Rescheduled. To the day before yesterday.",
      "Who gave the AI a job?",
      "You did. Yesterday. After the deadline.",
    ],
  ],
] as const;
export const scenes: Scene[] = data.map(
  ([
    id,
    title,
    genre,
    difficulty,
    duration,
    ,
    ,
    film,
    source,
    names,
    texts,
  ]) => ({
    id,
    title,
    genre,
    difficulty,
    duration,
    offset: 0,
    image: `/scenes/${id}.webp`,
    video: `/scenes/${id}.mp4`,
    background: `/scenes/${id}-bg.mp3`,
    description: `Dub a scene from ${film}. Follow the script or improvise your own lines.`,
    language: "English",
    characters: names.map((name, i) => ({
      id: `c${i}`,
      name,
      color: ["#a78bfa", "#fbbf24", "#6ee7b7", "#fb7185"][i % 4],
    })),
    lines: texts.map((text, i) => ({
      id: `l${i}`,
      characterId: `c${i % names.length}`,
      text,
      start: i * (duration / texts.length) + 0.5,
      end: (i + 1) * (duration / texts.length) - 0.3,
    })),
    tags: [
      genre,
      "Creative dubbing",
      names.length > 2 ? "For groups" : "Quick take",
    ],
    author: "DubRoom · starter collection",
    source,
    license: `© Blender Foundation · ${new URL(source).hostname} · CC BY 3.0`,
    version: 1,
    visibility: "public",
  }),
);
const previousMeeting = { ...scenes[2], video: "/scenes/steel-v1.mp4" };
export const catalogAssets = [...scenes, previousMeeting];

export function resolveCatalogAssets(scene: Scene): Scene {
  const index = data.findIndex(
    ([, , , , duration, offset, key]) =>
      scene.video === legacyFilms[key] &&
      scene.offset === offset &&
      scene.duration <= duration,
  );
  // The original meeting included the opening titles. Only new sessions use
  // the revised excerpt, so an existing performance never changes timing.
  if (index < 0) return scene;
  const clip = scenes[index].id === "steel" ? previousMeeting : scenes[index];
  return {
    ...scene,
    video: clip.video,
    offset: 0,
    image:
      scene.image === legacyImages[data[index][6]] ? clip.image : scene.image,
    source: clip.source,
    license: clip.license,
  };
}

export function time(n: number) {
  return `${Math.floor(n / 60)
    .toString()
    .padStart(2, "0")}:${Math.floor(n % 60)
    .toString()
    .padStart(2, "0")}`;
}
