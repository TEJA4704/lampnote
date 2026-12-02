// Just enough of Foliate.js's shape for Lampnote's book view (view.js is plain JavaScript).
export const makeBook: (file: File | Blob) => Promise<any>;
export class ResponseError extends Error {}
export class NotFoundError extends Error {}
export class UnsupportedTypeError extends Error {}
export class View extends HTMLElement {
  book: any;
  renderer: any;
  lastLocation: any;
  history: any;
  isFixedLayout: boolean;
  open(book: any): Promise<void>;
  close(): void;
  init(opts: { lastLocation?: any; showTextStart?: boolean }): Promise<void>;
  goTo(target: any): Promise<any>;
  goToFraction(frac: number): Promise<void>;
  goToTextStart(): Promise<any>;
  prev(distance?: number): Promise<void>;
  next(distance?: number): Promise<void>;
  goLeft(): Promise<void>;
  goRight(): Promise<void>;
  getCFI(index: number, range?: Range): string;
  getSectionFractions(): number[];
  search(opts: { query: string; index?: number; matchCase?: boolean; matchDiacritics?: boolean; matchWholeWords?: boolean }): AsyncGenerator<any>;
  clearSearch(): void;
  select(target: any): Promise<void>;
  deselect(): void;
}
