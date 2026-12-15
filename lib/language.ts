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

const labels: Record<string, string> = {
  "Усі сцени": "All scenes", "Комедія": "Comedy", "Фентезі": "Fantasy",
  "Пригоди": "Adventure", "Драма": "Drama", "Анімація": "Animation",
  "Легка": "Easy", "Середня": "Medium", "Складна": "Hard",
  "Українська": "Ukrainian", "Англійська": "English",
  "Творча озвучка": "Creative dubbing", "Для компанії": "For groups",
  "Швидкий дубль": "Quick take", "Власна сцена": "Custom scene",
  "Авторський контент": "Original content",
};

const ukrainianLabels = Object.fromEntries(Object.entries(labels).map(([uk, en]) => [en, uk]));

export function formatLabel(value: string, locale: Locale) {
  const dictionary = locale === "uk" ? ukrainianLabels : labels;
  return Object.hasOwn(dictionary, value) ? dictionary[value] : value;
}
