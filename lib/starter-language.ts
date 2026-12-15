import { scenes } from "./scenes";
import type { Scene } from "./types";
import type { Locale } from "./language";

type Script = { title: string; film: string; names: string[]; lines: string[] };
const english: Record<string, Script> = {
  sintel: {
    title: "The Dragon Has Something to Say", film: "Sintel",
    names: ["Traveler", "Dragon"],
    lines: ["I crossed half the world to find you.", "You could've just texted.",
      "You never reply!", "I'm a dragon. Have you seen these claws?",
      "So, are we friends?", "As long as you don't eat my dinner."],
  },
  bunny: {
    title: "Who Took My Carrot?", film: "Big Buck Bunny",
    names: ["Rabbit", "Squirrel", "Bird"],
    lines: ["Right. Who took my carrot?", "First I've heard of a carrot.",
      "Then what's that behind your back?", "It's… an orange umbrella.",
      "Looks like rain.", "You two owe me lunch."],
  },
  steel: {
    title: "The Meeting That Went Too Far", film: "Tears of Steel",
    names: ["Captain", "Engineer", "Robot"],
    lines: ["Team, we've got a little problem.", "If it's the printer again, I quit.",
      "Threat detected. Coffee depleted.", "Abort mission. Everybody back to base.",
      "Who's going to save the world?", "Coffee first. Humanity second."],
  },
  "sintel-night": {
    title: "My Friend Knows a Shortcut", film: "Sintel",
    names: ["Friend", "Skeptic"],
    lines: ["I know a shortcut.", "You said that three hours ago.", "Look at that view!",
      "I'm looking at five percent battery.", "At least we'll have a story to tell.",
      "Yeah. To the rescue team."],
  },
  "bunny-solo": {
    title: "A Monday Morning Monologue", film: "Big Buck Bunny", names: ["Narrator"],
    lines: ["New day. New opportunities.", "Like the opportunity to sleep five more minutes.",
      "They say successful people get up early.", "I'll be successful after lunch."],
  },
  "steel-fast": {
    title: "Humanity's Final Deadline", film: "Tears of Steel",
    names: ["Commander", "Analyst", "Pilot", "AI"],
    lines: ["How much time do we have?", "The deadline was yesterday.",
      "I asked you to move it!", "Rescheduled. To the day before yesterday.",
      "Who gave the AI a job?", "You did. Yesterday. After the deadline."],
  },
};

const englishScenes = scenes.map((scene): Scene => {
  const script = english[scene.id];
  return {
    ...scene, title: script.title, language: "English", author: "DubRoom · starter collection",
    description: `Dub a scene from ${script.film}. Follow the script or improvise your own lines.`,
    characters: scene.characters.map((character, i) => ({ ...character, name: script.names[i] })),
    lines: scene.lines.map((line, i) => ({ ...line, text: script.lines[i] })),
  };
});

export function starterScene(scene: Scene, locale: Locale): Scene {
  if (scene.owner) return scene;
  const collection = locale === "en" ? englishScenes : scenes;
  return collection.find((starter) => starter.id === scene.id) ?? scene;
}
