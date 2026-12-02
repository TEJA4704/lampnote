// The shape of Foliate.js's comic-book.js, for Lampnote's tar and 7z comics.
export const makeComicBook: (
  loader: { entries: { filename: string }[]; loadBlob: (name: string, type?: string) => Promise<Blob | null> | Blob | null; getSize: (name: string) => number },
  file: { name: string },
) => any;
