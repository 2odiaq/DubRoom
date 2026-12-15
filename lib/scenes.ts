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
    "Дракон має дещо сказати",
    "Фентезі",
    "Легка",
    30,
    170,
    "sintel",
    "Sintel",
    "https://durian.blender.org/sharing/",
    ["Мандрівниця", "Дракон"],
    [
      "Я пройшла пів світу, щоб тебе знайти.",
      "Можна було просто написати.",
      "Ти ж не відповідаєш на повідомлення!",
      "Я дракон. У мене лапи.",
      "То ми друзі?",
      "Поки ти не з’їла мою вечерю.",
    ],
  ],
  [
    "bunny",
    "Хто забрав мою моркву?",
    "Комедія",
    "Легка",
    24,
    130,
    "bunny",
    "Big Buck Bunny",
    "https://peach.blender.org/about/",
    ["Кролик", "Білка", "Пташка"],
    [
      "Так. У кого моя морква?",
      "Уперше чую про якусь моркву.",
      "А що це в тебе за спиною?",
      "Це… дуже помаранчева парасолька.",
      "Схоже, буде дощ.",
      "Ви обоє мені винні обід.",
    ],
  ],
  [
    "steel",
    "Нарада, що зайшла надто далеко",
    "Sci-fi",
    "Середня",
    36,
    50,
    "steel",
    "Tears of Steel",
    "https://mango.blender.org/sharing/",
    ["Капітан", "Інженер", "Робот"],
    [
      "Колеги, у нас невелика проблема.",
      "Якщо це знову принтер, я звільняюся.",
      "Виявлено загрозу. Каву вичерпано.",
      "Скасовуємо місію. Усім на базу.",
      "А світ рятувати хто буде?",
      "Спочатку кава. Потім людство.",
    ],
  ],
  [
    "sintel-night",
    "Коли друг знає короткий шлях",
    "Пригоди",
    "Середня",
    28,
    110,
    "sintel",
    "Sintel",
    "https://durian.blender.org/sharing/",
    ["Друг", "Скептик"],
    [
      "Я знаю тут короткий шлях.",
      "Ти це казав три години тому.",
      "Подивись, який краєвид!",
      "А я дивлюся на останні п’ять відсотків батареї.",
      "Зате буде що розповісти.",
      "Так. Рятувальникам.",
    ],
  ],
  [
    "bunny-solo",
    "Внутрішній монолог у понеділок",
    "Комедія",
    "Легка",
    20,
    60,
    "bunny",
    "Big Buck Bunny",
    "https://peach.blender.org/about/",
    ["Оповідач"],
    [
      "Новий день. Нові можливості.",
      "Можливість поспати ще п’ять хвилин.",
      "Кажуть, успішні люди встають рано.",
      "Я буду успішним після обіду.",
    ],
  ],
  [
    "steel-fast",
    "Останній дедлайн людства",
    "Sci-fi",
    "Складна",
    30,
    80,
    "steel",
    "Tears of Steel",
    "https://mango.blender.org/sharing/",
    ["Командир", "Аналітик", "Пілот", "ШІ"],
    [
      "Скільки в нас часу?",
      "Дедлайн був учора.",
      "Я ж просив перенести!",
      "Перенесено. На позавчора.",
      "Хто дав роботу штучному інтелекту?",
      "Ви. Вчора. Після дедлайну.",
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
    description: `Твоя версія сцени з ${film}. Авторський сценарій для творчої озвучки: змінюй слова та імпровізуй.`,
    language: "Українська",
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
      "Творча озвучка",
      names.length > 2 ? "Для компанії" : "Швидкий дубль",
    ],
    author: "DubRoom · стартова добірка",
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
