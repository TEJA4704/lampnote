// A small sample folder used when the editor runs in a plain browser (for
// testing and for a first look). The desktop app works on real folders.

const pixel =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="220" viewBox="0 0 640 220"><rect width="640" height="220" rx="14" fill="#e9e3d6"/><circle cx="120" cy="110" r="56" fill="#b4532a" opacity=".85"/><rect x="220" y="62" width="300" height="18" rx="9" fill="#7b7466"/><rect x="220" y="100" width="240" height="18" rx="9" fill="#a39b8b"/><rect x="220" y="138" width="270" height="18" rx="9" fill="#c4bcab"/></svg>`,
  );

export const SAMPLE_IMAGE = pixel;

export const sampleFiles: Record<string, string> = {
  '/Notes/Welcome.md': `---
title: Welcome to Lampnote
tags: [guide, sample]
---

# Welcome to Lampnote

Lampnote is a calm place to **read and write Markdown**. The file on disk is the
truth: lines you do not touch are *never* changed. Try ==highlighting==,
~~strikethrough~~, \`inline code\`, H~2~O, x^2^ and a [link](https://example.com).

[toc]

## Writing

> [!NOTE]
> Markdown symbols hide when the cursor leaves them. Put the cursor back on a
> word to see its symbols again.

- A plain list item
- Another item with a [[Project plan]] wiki link
  - A nested item
  - And one more
- [ ] An open task
- [x] A finished task

1. First step
2. Second step
3. Third step

A footnote keeps the page quiet.[^1] Emoji work too :sparkles: and so does
తెలుగు వచనం (Telugu text) inside the same line.

[^1]: This is the footnote text.

## Tables

| Stage      | Days | Owner |
| ---------- | ---: | :---: |
| Prototype  |    5 | Asha  |
| Daily use  |   12 | Asha  |
| Extras     |   20 | Both  |

## Code

\`\`\`ts
export function greet(name: string): string {
  return \`Hello, \${name}\`;
}
\`\`\`

## Maths

Inline maths such as $e^{i\\pi} + 1 = 0$ sits in the line. A block stands alone:

$$
\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}
$$

## Diagrams

\`\`\`mermaid
flowchart LR
  A[Write] --> B{Looks right?}
  B -->|Yes| C[Share]
  B -->|No| A
\`\`\`

## Charts

\`\`\`vega-lite
{
  "data": {"values": [
    {"stage": "Prototype", "days": 5},
    {"stage": "Daily use", "days": 12},
    {"stage": "Extras", "days": 20}
  ]},
  "mark": "bar",
  "encoding": {
    "x": {"field": "stage", "type": "nominal", "sort": null, "title": null},
    "y": {"field": "days", "type": "quantitative", "title": "Days"}
  }
}
\`\`\`

## Pictures

![A sample picture](assets/sample.svg)

## Review marks

Suggestions use CriticMarkup: {++added words++}, {--removed words--},
{~~old~>new~~} and a comment for your AI helper {>>Please tighten this paragraph<<}.

---

That is the tour. Open the command palette with **Ctrl+Shift+P** to see everything.
`,
  '/Notes/Project plan.md': `# Project plan

This plan links back to [[Welcome]] and to the [reading list](Reading/List.md).

## Goals

- Ship a calm editor #editor
- Keep every file untouched unless edited #fidelity

## Timeline

| Month | Milestone |
| ----- | --------- |
| Dec   | Prototype |
| Jan   | Daily use |

## Open questions

- [ ] Which fonts feel best for long reading?
- [ ] Is the table editor fast enough?
`,
  '/Notes/Reading/List.md': `# Reading list

1. *The Elements of Typographic Style*
2. *Thinking with Type*

See the [project plan](../Project%20plan.md#goals) for how these are used.

A broken link for testing: [missing page](Nowhere.md).
`,
  '/Notes/Slides.md': `# A short talk

Made from plain Markdown

---

## Why Markdown

- Plain text lasts
- It opens anywhere

---

## Thank you
`,
  '/Notes/data/sales.csv': `month,sales
Jan,12
Feb,18
Mar,9
Apr,24
`,
};

export const sampleBinary: Record<string, string> = {
  '/Notes/assets/sample.svg': pixel,
  '/Notes/assets/unused.svg': pixel,
};
