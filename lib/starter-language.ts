import { scenes } from "./scenes";
import type { Scene } from "./types";
import type { Locale } from "./language";

type Script = { title: string; film: string; names: string[]; lines: string[] };
const ukrainian: Record<string, Script> = {
  "sintel": {
    "title": "Дракон має дещо сказати",
    "film": "Sintel",
    "names": [
      "Мандрівниця",
      "Дракон"
    ],
    "lines": [
      "Я пройшла пів світу, щоб тебе знайти.",
      "Можна було просто написати.",
      "Ти ж не відповідаєш на повідомлення!",
      "Я дракон. У мене лапи.",
      "То ми друзі?",
      "Поки ти не з’їла мою вечерю."
    ]
  },
  "bunny": {
    "title": "Хто забрав мою моркву?",
    "film": "Big Buck Bunny",
    "names": [
      "Кролик",
      "Білка",
      "Пташка"
    ],
    "lines": [
      "Так. У кого моя морква?",
      "Уперше чую про якусь моркву.",
      "А що це в тебе за спиною?",
      "Це… дуже помаранчева парасолька.",
      "Схоже, буде дощ.",
      "Ви обоє мені винні обід."
    ]
  },
  "steel": {
    "title": "Нарада, що зайшла надто далеко",
    "film": "Tears of Steel",
    "names": [
      "Капітан",
      "Інженер",
      "Робот"
    ],
    "lines": [
      "Колеги, у нас невелика проблема.",
      "Якщо це знову принтер, я звільняюся.",
      "Виявлено загрозу. Каву вичерпано.",
      "Скасовуємо місію. Усім на базу.",
      "А світ рятувати хто буде?",
      "Спочатку кава. Потім людство."
    ]
  },
  "sintel-night": {
    "title": "Коли друг знає короткий шлях",
    "film": "Sintel",
    "names": [
      "Друг",
      "Скептик"
    ],
    "lines": [
      "Я знаю тут короткий шлях.",
      "Ти це казав три години тому.",
      "Подивись, який краєвид!",
      "А я дивлюся на останні п’ять відсотків батареї.",
      "Зате буде що розповісти.",
      "Так. Рятувальникам."
    ]
  },
  "bunny-solo": {
    "title": "Внутрішній монолог у понеділок",
    "film": "Big Buck Bunny",
    "names": [
      "Оповідач"
    ],
    "lines": [
      "Новий день. Нові можливості.",
      "Можливість поспати ще п’ять хвилин.",
      "Кажуть, успішні люди встають рано.",
      "Я буду успішним після обіду."
    ]
  },
  "steel-fast": {
    "title": "Останній дедлайн людства",
    "film": "Tears of Steel",
    "names": [
      "Командир",
      "Аналітик",
      "Пілот",
      "ШІ"
    ],
    "lines": [
      "Скільки в нас часу?",
      "Дедлайн був учора.",
      "Я ж просив перенести!",
      "Перенесено. На позавчора.",
      "Хто дав роботу штучному інтелекту?",
      "Ви. Вчора. Після дедлайну."
    ]
  }
};

const ukrainianScenes = scenes.map((scene): Scene => {
  const script = ukrainian[scene.id];
  return {
    ...scene, title: script.title, language: "Українська", author: "DubRoom · стартова добірка",
    description: `Твоя версія сцени з ${script.film}. Авторський сценарій для творчої озвучки: змінюй слова та імпровізуй.`,
    characters: scene.characters.map((character, i) => ({ ...character, name: script.names[i] })),
    lines: scene.lines.map((line, i) => ({ ...line, text: script.lines[i] })),
  };
});

export function starterScene(scene: Scene, locale: Locale): Scene {
  if (scene.owner) return scene;
  const collection = locale === "uk" ? ukrainianScenes : scenes;
  return collection.find((starter) => starter.id === scene.id) ?? scene;
}
