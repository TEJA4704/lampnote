# Icon packs

Lampnote draws every icon, its own and the PDF bar's, from one icon pack. Three are built in: **Lucide** (soft rounded lines, ISC licence; the default), **Fluent** (Microsoft's Windows icons, 24 px regular, MIT) and **Phosphor** (regular weight, MIT). Fluent and Phosphor draw all of Lampnote's 160 icons; each is read only when chosen, and neither can be removed. Another pack is a single JSON file; it is added in **Settings → Look → Icons** with "Add from a file…" or "Add from a link…" (an https address; a GitHub page address of the file works too), and kept in the data folder's `icon-packs` folder. Any icon a pack does not draw is drawn by Lucide, so a pack can be small.

## The file

```json
{
  "lampnote-icon-pack": 1,
  "name": "My icons",
  "author": "Your name",
  "license": "MIT",
  "licenseUrl": "https://example.com/LICENSE",
  "style": "line",
  "strokeWidth": 1.75,
  "icons": {
    "search": ["M10 3a7 7 0 1 0 0 14a7 7 0 1 0 0-14z", "M21 21l-6-6"],
    "folder": ["M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"]
  }
}
```

- `style`: `"line"` (each path drawn as a line, like Lucide) or `"fill"` (each path filled).
- `strokeWidth`: for line packs, the line's width on the 24 × 24 grid (from 0 to 4; 1.75 if left out).
- `icons`: each name (below) with one or more SVG path strings on a **24 × 24 grid**.

## What is checked, and why it is safe

A pack is drawings only. Before a pack is used, every drawing must be plain path data (the letters `M L H V C S Q T A Z` in either case, numbers, spaces and commas): no other text, no scripts, no addresses, nothing fetched. At most 1,000 icons and 24 paths for each icon, and a file of at most 2 MB. A pack that fails any of this is not used, and Settings says why.

## The names

alert, alignBottom, alignCenter, alignCenterH, alignEnd, alignLeft, alignMiddle, alignRight, alignStart, alignTop, area, arrowDown, arrowUp, arrowUpDown, blackout, bold, book, bookClosed, bot, braces, branch, brush, calibrate, callout, camera, chart, check, chevDown, chevLeft, chevRight, chevUp, chevronsDown, chevronsUp, circle, circleCheck, clock, code, columns, command, comment, commit, copy, distance, dots, doublePage, down, download, duplicate, editText, expand, externalLink, eye, eyeOff, file, fileExport, fileImport, filePlus, fileText, filter, fitPage, fitWidth, folder, folderOpen, follow, footprints, formButton, formCheckbox, formDesign, formRadio, formSelect, formTextfield, fullscreen, fullscreenExit, github, globe, graph, group, hand, hash, highlighter, history, horizontal, image, insertText, italic, line, lineArrow, link, linkOff, linkPlain, list, lock, map, marquee, menu, mindmap, minus, note, outline, pageByPage, pageTurnLeft, pageTurnRight, pages, palette, panelLeft, panelRight, paperclip, pencil, pencilLine, perimeter, pin, play, plus, pointer, polygon, present, print, redo, refresh, replace, rows, ruler, save, search, send, settings, shapes, shield, signature, singlePage, sliders, sparkles, split, square, squiggly, stamp, stop, strikethrough, table, tag, text, trash, turnLeft, turnRight, type, underline, undo, ungroup, unlock, up, vertical, volume, widgetEdit, wrap, x, zigzag, zoomArea, zoomDefault, zoomIn, zoomOut.

What each one is: `src/ui/icons.ts` (`LUCIDE`, the Lucide icon each name has by default; `VIEWER_ICONS`, which PDF-bar icon each name draws).

## Making a pack from an icon set

`scripts/make-icon-pack.mjs` turns a folder of SVG files into a pack. It takes a map from Lampnote's names to file names, and puts each SVG's shapes on the 24 grid whatever its own size (Phosphor's 256, Material's 960, Fluent's 24):

```
node scripts/make-icon-pack.mjs my-map.json my-pack.json
```

See the comment at the top of the script for the map's form. Keep the icon set's licence and its author in the pack: they are shown in Settings.

The built-in Fluent and Phosphor packs were made this way (5 December 2026), from `@fluentui/svg-icons` 1.1.347 and `@phosphor-icons/core` 2.1.1 on npm; their maps are `scripts/icon-maps/fluent.json` and `scripts/icon-maps/phosphor.json`. To make them again: `npm pack` each package, unpack it into `.icon-sets/fluent` or `.icon-sets/phosphor` (left out of Git), and run the script with the map, writing to `src/ui/packs/`.

## Licences

Use only icon sets whose licence allows it, and say which in the pack. Lucide is ISC; Fluent's system icons, Phosphor and Tabler are MIT; Material Symbols are Apache 2.0. **Apple's SF Symbols and iOS icons may not be used**: Apple licenses them for apps on Apple's own platforms. Remix Icon has its own licence since January 2026: read it first. The licence texts of the two built-in sets are in `src/ui/packs/` and go into the app's `licenses` folder when it is built; both are listed in THIRD_PARTY_NOTICES.md.
