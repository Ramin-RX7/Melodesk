export const mediaFormats = {
  mp3: { mime: "audio/mpeg", tags: "id3" },
  mp4: { mime: "video/mp4", tags: "mp4" },
  m4a: { mime: "audio/mp4" },
  ogg: { mime: "audio/ogg" },
  flac: { mime: "audio/flac" },
  wav: { mime: "audio/wav" },
} as const;

export function mediaFormat(file: string) {
  const extension = /\.([^.\\/]+)$/.exec(file)?.[1].toLowerCase();
  return extension && Object.prototype.hasOwnProperty.call(mediaFormats, extension)
    ? mediaFormats[extension as keyof typeof mediaFormats]
    : undefined;
}

export function tagFormat(file: string) {
  const format = mediaFormat(file);
  return format && "tags" in format ? format.tags : undefined;
}
