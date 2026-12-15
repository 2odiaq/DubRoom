export const MiB = 1024 * 1024;
export const maxSeconds = 30 * 60;
export const maxLines = 1000;
export const storageBytes = 4096 * MiB;
export const partBytes = 8 * MiB;
export const fileLimits = {
  clip: 1024,
  render: 1024,
  background: 384,
  reference: 384,
  take: 128,
  thumb: 3,
} as const;
export type MediaKind = keyof typeof fileLimits;
