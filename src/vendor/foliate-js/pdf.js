// Not taken from Foliate.js: Lampnote opens PDFs in its own PDF view (src/kinds/views/pdfView.ts).
// view.js asks for this file only when it is handed a PDF, which Lampnote never does.
export const makePDF = async () => {
  throw new Error('PDFs are opened by Lampnote’s own PDF view.');
};
