// Builds release/iMS-OS-Training-Courses-prototype.html: one self-contained file (engine, library and the live Northfield capture inlined).
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const r = await build({ entryPoints: [new URL('./app.js', import.meta.url).pathname], bundle: true, format: 'iife', minify: true, write: false, loader: { '.json': 'json' }, target: ['es2020'], legalComments: 'none' });
const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const page = readFileSync(new URL('./prototype.html', import.meta.url), 'utf8').replace('<!--BUNDLE-->', () => `<script>${js}</script>`);
mkdirSync(new URL('../release/', import.meta.url), { recursive: true });
writeFileSync(new URL('../release/iMS-OS-Training-Courses-prototype.html', import.meta.url), page);
console.log('built release/iMS-OS-Training-Courses-prototype.html', Math.round(page.length / 1024), 'KB');
