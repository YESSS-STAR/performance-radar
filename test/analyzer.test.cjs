const assert = require('node:assert/strict');
const test = require('node:test');
const { analyze } = require('../dist/analyzer');

const ids = (source, file = '/example.ts', disabled = []) => analyze(file, source, disabled).findings.map(item => item.id);
const cases = [
  ['PR001', 'for (const a of rows) { for (const b of items) { use(a,b); } }', 'for (const a of rows) use(a);'],
  ['PR002', 'for (const id of ids) { rows.find(row => row.id === id); }', 'rows.find(row => row.id === id);'],
  ['PR003', 'for (const id of ids) { rows.sort(); }', 'rows.sort(); for (const id of ids) use(id);'],
  ['PR004', 'for (const id of ids) { use([...rows]); use(rows.slice()); }', 'const copy = [...rows]; use(copy);'],
  ['PR005', 'async function f() { for (const row of rows) { await save(row); } }', 'async function f() { await save(rows); }'],
  ['PR006', 'import {readFileSync as read} from "node:fs"; async function f() { read("x"); }', 'import { readFileSync as read } from "node:fs"; async function f(read) { read("x"); }'],
  ['PR007', 'async function f() { for (const url of urls) await fetch(url); }', 'async function f(fetch) { for (const url of urls) await fetch(url); }'],
  ['PR008', 'export const view = <Item onClick={() => select()} />;', 'export const view = <button onClick={() => select()} />;', '/example.tsx'],
  ['PR009', 'import { PrismaClient } from "@prisma/client"; const prisma=new PrismaClient(); for (const row of rows) { prisma.user.findMany(); }',
    'import { PrismaClient } from "@prisma/client"; const prisma=new PrismaClient(); for (const prisma of rows) { prisma.user.findMany(); }']
];

for (const [id, positive, negative, file] of cases) {
  test(id + ' detects its pattern and rejects a near miss', () => {
    assert.ok(ids(positive, file).includes(id));
    assert.ok(!ids(negative, file).includes(id));
    assert.ok(!ids(positive, file, [id]).includes(id));
  });
}

test('does not treat a deferred callback body or for initializer as repeated', () => {
  const source = 'for (let first = rows.find(predicate); check(first); step()) { hooks.push(() => rows.find(predicate)); }';
  assert.ok(!ids(source).includes('PR002'));
});

test('reports a precise search token and never returns measured metrics', () => {
  const source = 'for (let id of ids) { rows.find(x => x.id === id); }';
  const [result] = analyze('/example.js', source).findings;
  assert.equal(source.slice(result.start, result.end), 'find');
  assert.equal(result.confidence, 'potential');
  assert.match(result.conditions, /static upper estimate/);
});

test('finds repeated conditions but does not report a once-only for-of iterable', () => {
  assert.ok(ids('while (rows.find(check)) { step(); }').includes('PR002'));
  assert.ok(!ids('for (const row of rows.find(check)) { step(row); }').includes('PR002'));
});
