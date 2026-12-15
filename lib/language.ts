export type Locale = "en" | "uk";
export const localeCookie = "dubroom-language";

export function readLocale(value: string | undefined): Locale {
  return value === "uk" ? "uk" : "en";
}

export const pageText = {
  en: {
    title: "DubRoom — your scene, your voice",
    description: "Pick a scene, invite your friends and record your own dub in the browser.",
  },
  uk: {
    title: "DubRoom — твоя сцена, твій голос",
    description: "Обирай сцену, збирай друзів та створюй власний дубляж прямо у браузері.",
  },
};

const ukrainianLabels: Record<string, string> = {
  "All scenes": "Усі сцени", "Comedy": "Комедія", "Fantasy": "Фентезі",
  "Adventure": "Пригоди", "Drama": "Драма", "Animation": "Анімація",
  "Easy": "Легка", "Medium": "Середня", "Hard": "Складна",
  "Ukrainian": "Українська", "English": "Англійська",
  "Creative dubbing": "Творча озвучка", "For groups": "Для компанії",
  "Quick take": "Швидкий дубль", "Custom scene": "Власна сцена",
  "Original content": "Авторський контент",
};

const englishLabels = Object.fromEntries(Object.entries(ukrainianLabels).map(([en, uk]) => [uk, en]));

export function formatLabel(value: string, locale: Locale) {
  const dictionary = locale === "uk" ? ukrainianLabels : englishLabels;
  return Object.hasOwn(dictionary, value) ? dictionary[value] : value;
}
