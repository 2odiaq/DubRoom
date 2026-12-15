import type { Scene } from "./types";

export function matchesQuery(
  scene: Scene,
  query: string,
  label: (s: string) => string,
) {
  const tokens = query.toLowerCase().trim().split(/\s+/u);
  const fields = [
    scene.title,
    scene.author,
    scene.description,
    label(scene.language),
    label(scene.genre),
    label(scene.difficulty),
    ...scene.tags.map(label),
    ...scene.characters.map((c) => c.name),
    ...scene.lines.map((l) => l.text),
  ]
    .join(" ")
    .toLowerCase();
  return tokens.every((token) => fields.includes(token));
}

const validId = /^[a-zA-Z0-9_-]{1,80}$/;
export function readDestination(search: string) {
  const params = new URLSearchParams(search);
  const id = (key: string) => {
    const value = params.get(key);
    return value && validId.test(value) ? value : undefined;
  };
  return {
    room: id("room"),
    invite: id("invite"),
    scene: id("scene"),
    dub: id("dub"),
    view: id("view"),
    upload: params.get("upload") === "1",
  };
}

export function readInvitation(input: string, origin: string) {
  try {
    const url = new URL(input.trim());
    if (
      url.origin !== origin ||
      url.pathname !== "/" ||
      url.username ||
      url.password
    )
      return null;
    const { room, invite } = readDestination(url.search);
    if (room && invite) return { id: room, invite };
  } catch {
    // Invalid text has the same recovery path as an incomplete invitation.
  }
  return null;
}
