// Reproducible synthetic workload; no app data, network, or UI interactions.
import { existsSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { createServer } from 'vite';
const server = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
try {
  const baseline = { notes: Array.from({ length: 100 }, (_, n) => ({
    id: `note-${n}`, title: `Project ${n}`, color: 'yellow', items: Array.from({ length: 50 }, (_, i) => ({
      id: `item-${n}-${i}`, tagId: 'todo', depth: 0, text: `Task ${i}: ${'details '.repeat(20)}`,
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Rich text '.repeat(20) }] }] },
    })),
  })), tags: [{ id: 'todo', name: 'Todo', color: '#9296a0' }] };
  const edited = { ...baseline, notes: baseline.notes.map((note, index) => index === 99 ? { ...note, title: 'Edited' } : note) };
  const equalCopy = { ...baseline, notes: baseline.notes.map(note => ({ ...note })) };
  const workloads = [['unchanged', baseline], ['edited last note', edited], ['equal copied notes', equalCopy]];
  const methods = [['whole-board JSON', (a, b) => JSON.stringify(a) === JSON.stringify(b)]];
  if (existsSync('src/lib/stickyEquality.ts')) { const { stickyBoardsEqual } = await server.ssrLoadModule('/src/lib/stickyEquality.ts'); methods.push(['cached note equality', stickyBoardsEqual]); }
  console.log(`Fixture: 100 notes × 50 rich-text items; ${(JSON.stringify(baseline).length / 1048576).toFixed(2)} MiB JSON. Node ${process.version}.`);
  for (const [name, compare] of methods) for (const [workload, value] of workloads) {
    for (let i = 0; i < 10; i++) compare(baseline, value);
    const timings = [];
    for (let i = 0; i < 100; i++) { const start = performance.now(); compare(baseline, value); timings.push(performance.now() - start); }
    timings.sort((a, b) => a - b);
    console.log(`${name} / ${workload}: median ${timings[50].toFixed(3)} ms; p95 ${timings[95].toFixed(3)} ms`);
  }
  // Simulate actual edits: each iteration creates a new immutable note.
  if (methods.length > 1) {
    const compare = methods[1][1];
    const timings = [];
    for (let i = 0; i < 100; i++) {
      const next = { ...baseline, notes: baseline.notes.map((note, index) => index === 99 ? { ...note, title: `Edit ${i}` } : note) };
      const start = performance.now(); compare(baseline, next); timings.push(performance.now() - start);
    }
    timings.sort((a, b) => a - b);
    console.log(`cached note equality / new immutable edits: median ${timings[50].toFixed(3)} ms; p95 ${timings[95].toFixed(3)} ms`);
  }
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { default: WindowedList } = await server.ssrLoadModule('/src/components/WindowedList.tsx');
  const rows = Array.from({ length: 10000 }, (_, id) => ({ id: String(id) }));
  const row = item => React.createElement('button', { key: item.id }, item.id);
  for (const windowed of [false, true]) {
    const render = () => renderToStaticMarkup(windowed
      ? React.createElement(WindowedList, { items: rows, itemKey: item => item.id, rowHeight: 30, className: 'fixture', children: row })
      : React.createElement('div', null, rows.map(row)));
    render(); const timings = []; let html;
    for (let i = 0; i < 20; i++) { const start = performance.now(); html = render(); timings.push(performance.now() - start); }
    timings.sort((a, b) => a - b);
    console.log(`10,000 list rows / ${windowed ? 'windowed' : 'full'}: ${[...html.matchAll(/<button/g)].length} buttons; median SSR ${timings[10].toFixed(3)} ms; p95 ${timings[19].toFixed(3)} ms`);
  }
} finally { await server.close(); }
