// Pictures of every kind of text file in the real app, for looking at them.
//   npm run build && node scripts/kinds-shot.mjs [only-this-name]
// Pictures land in scripts/out/kind-*.png.
import fs from 'node:fs';
import path from 'node:path';
import { launch, wait, outDir } from './lib/launch.mjs';

const files = {
  'people.csv': 'id,name,city,joined,score,active\n' + Array.from({ length: 300 }, (_, i) => `${i + 1},"${['Asha Rao', 'Ben Ford', 'Chen Li', 'Dara O\'Neil', 'Eva Novak'][i % 5]}",${['Hyderabad', 'London', 'Shanghai', 'Dublin', 'Prague'][i % 5]},2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')},${(i * 37) % 1000}.5,${i % 3 ? 'true' : 'false'}`).join('\n') + '\n',
  'orders.json': JSON.stringify({ shop: 'Lampnote Books', updated: '2026-12-02T10:00:00Z', currency: 'EUR', orders: Array.from({ length: 40 }, (_, i) => ({ id: 1000 + i, customer: { name: ['Asha', 'Ben', 'Chen'][i % 3], email: `c${i}@example.com`, address: { city: 'Dublin', zip: 'D0' + (i % 9) } }, items: [{ sku: 'B-' + i, qty: (i % 4) + 1, price: 12.5 }], paid: i % 2 === 0, note: null })) }, null, 2) + '\n',
  'config.yaml': '# Service settings\nservice:\n  name: lampnote-sync   # shown in the dashboard\n  port: 8080\n  debug: false\n  # Where logs go\n  log_dir: /var/log/lampnote\ndatabase:\n  host: db.internal\n  user: app\n  password: s3cret-pa55\n  pool:\n    min: 2\n    max: 16\nfeatures:\n  - search\n  - export\n',
  'Cargo.toml': '[package]\nname = "demo"\nversion = "0.3.1"\nedition = "2024"\n# Not published\npublish = false\n\n[dependencies]\nserde = { version = "1", features = ["derive"] }\nrayon = "1.12"\n\n[profile.release]\nlto = true\nopt-level = 3\n',
  'app.ini': '; Main settings\n[general]\nlanguage = en\ntheme = paper\nautosave = yes\n\n[network]\n; Seconds before giving up\ntimeout = 30\nproxy =\n',
  '.env': '# Local only\nAPI_URL=https://api.example.com\nAPI_TOKEN=abc123secret\nDEBUG=true\nRETRIES=3\n',
  'feed.xml': '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0">\n  <channel>\n    <title>Lampnote news</title>\n    <link>https://example.com</link>\n    <!-- newest first -->\n    <item id="2" lang="en"><title>Tables arrive</title><pubDate>Tue, 02 Dec 2026</pubDate></item>\n    <item id="1" lang="en"><title>Hello</title><pubDate>Mon, 01 Dec 2026</pubDate></item>\n  </channel>\n</rss>\n',
  'page.html': '<!doctype html><html><head><title>About Lampnote</title><style>body{background:red}</style><script>alert(1)</script></head><body><h1>About</h1><p>A calm editor. <a href="https://example.com">Site</a></p><h2>Why</h2><p>Because files deserve care.</p><ul><li>Fast</li><li>Safe</li></ul></body></html>\n',
  'logo.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120"><circle cx="60" cy="60" r="50" fill="#b4532a"/><text x="60" y="68" font-size="28" text-anchor="middle" fill="white">LN</text><script>alert(1)</script></svg>\n',
  'server.log': Array.from({ length: 400 }, (_, i) => {
    const t = new Date(Date.UTC(2026, 11, 2, 9, 0, 0) + i * 9000 + (i > 200 ? 600000 : 0)).toISOString();
    const lv = i % 37 === 0 ? 'ERROR' : i % 11 === 0 ? 'WARN' : i % 5 === 0 ? 'DEBUG' : 'INFO';
    const line = `${t} ${lv} [worker-${i % 4}] request ${i} handled in ${(i * 13) % 400} ms`;
    return lv === 'ERROR' ? line + '\njava.lang.IllegalStateException: boom\n    at a.b.C.run(C.java:12)\n    at a.b.D.go(D.java:40)' : i % 50 === 7 ? [line, line, line].join('\n') : line;
  }).join('\n') + '\n',
  'change.diff': 'diff --git a/app.js b/app.js\n--- a/app.js\n+++ b/app.js\n@@ -1,5 +1,6 @@\n const a = 1;\n-const b = 2;\n+const b = 3;\n+const c = 4;\n function go() {\n   return a + b;\n }\n',
  'tool.py': 'import sys\n\ndef main(args):\n    """Say hello."""\n    for a in args:\n        print(f"hello {a}")\n\nif __name__ == "__main__":\n    main(sys.argv[1:])\n',
  'notes.txt': 'Shopping list\n\n- bread\n- milk\n\nCall Asha on Friday about the tables.\n',
  'events.jsonl': Array.from({ length: 50 }, (_, i) => JSON.stringify({ ts: 1764670000 + i * 60, user: 'u' + (i % 7), event: ['open', 'save', 'close'][i % 3], ms: (i * 17) % 300 })).join('\n') + '\n',
};
const only = process.argv[2];
const h = await launch({ files, open: 'people.csv', scale: 1.25, settings: { textWidth: 'full', autosave: false } });
try {
  for (const name of Object.keys(files)) {
    if (only && !name.includes(only)) continue;
    await h.open(name);
    await wait(900);
    const info = await h.page.evaluate(() => {
      const d = window.__lampnote.active();
      const rich = d.host.querySelector('.rich-host:not([hidden])');
      return { title: d.title, kind: d.kind.id, mode: d.handle.mode, rich: !!rich, buttons: [...document.querySelectorAll('.titlebar .seg button')].map((b) => b.textContent) };
    });
    console.log(name.padEnd(14), JSON.stringify(info));
    await h.page.screenshot({ path: path.join(outDir, `kind-${name.replace(/[^\w]/g, '_')}.png`) });
  }
  console.log('errors:', JSON.stringify(h.errors.slice(0, 5)));
} finally {
  await h.close();
}
process.exit(0);
