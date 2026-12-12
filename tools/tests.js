/* LeanBrowse's unit tests: how they run, and the helpers they share. The tests are in tools/tests/, by subject.
 *
 * They run in a browser, because the code they test is the page's own. Open tools/tests.html to see them, or run
 * `python tools/check.py`, which opens that page in a hidden browser and reports in the terminal.
 * A few tests read real folders (the example project and tools/fixtures). A page cannot read a folder by itself, so
 * check.py collects those with tools/cache.py and hands them over as window.FIXTURES; opened by hand, those tests are
 * listed as skipped.
 */
'use strict';
const P = window.LeanBrowseParser, G = window.LeanBrowseGraph, C = window.LeanBrowseConfig;

/* ---- running a test ---- */

const TESTS = window.TESTS = { results: [], done: false };        // check.py reads these
class Skip extends Error {}

function test(name, fn) {
  const result = { name, ok: true };
  try {
    fn();
  } catch (e) {
    if (e instanceof Skip) result.skipped = e.message;
    else Object.assign(result, { ok: false, error: e.message });
  }
  TESTS.results.push(result);
}

const fail = (why, message) => {
  throw new Error((message ? message + ': ' : '') + why);
};

/** A value as text for a message. */
const show = value => {
  const text = JSON.stringify(value, (key, x) => (x === undefined ? '«undefined»' : x));
  if (text === undefined) return String(value);
  return text.length > 300 ? text.slice(0, 300) + '…' : text;
};

const same = (a, b) => {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length &&
    keys.every(key => Object.prototype.hasOwnProperty.call(b, key) && same(a[key], b[key]));
};

const assert = {
  ok(value, message) {
    if (!value) fail('expected something true, got ' + show(value), message);
  },
  equal(value, expected, message) {
    if (!Object.is(value, expected)) fail('got ' + show(value) + ', expected ' + show(expected), message);
  },
  deepEqual(value, expected, message) {
    if (!same(value, expected)) fail('got ' + show(value) + ', expected ' + show(expected), message);
  },
  match(text, pattern, message) {
    if (!pattern.test(text)) fail(show(text) + ' does not match ' + pattern, message);
  },
};

/* ---- what tests are made of ---- */

/** A file of a project; LaTeX files too. */
const lean = (path, text) => ({ path, text });
/** The labels of a project's results. */
const names = p => p.nodes.map(n => n.id);
/** The labels of what the result `a` uses. */
const uses = (p, a) => p.edges.filter(e => p.nodes[e[0]].id === a).map(e => p.nodes[e[1]].id).sort();
/** The names of results in the code of a result or a part (Result.resultNames), each as 'text → Lean name'. */
function resultNamesIn(p, shown) {
  const out = [];
  for (let k = 0; k < shown.resultNames.length; k += 3) {
    const [offset, length, result] = shown.resultNames.slice(k, k + 3);
    out.push(shown.code.slice(offset, offset + length) + ' → ' + p.nodes[result].name);
  }
  return out;
}

/** A folder collected by check.py: { files: [{path, text, mtime}], own, problems }. */
function FIX(name) {
  if (!window.FIXTURES) throw new Skip('needs the folders that `python tools/check.py` hands over');
  return JSON.parse(JSON.stringify(window.FIXTURES[name]));
}

// A project's files can come from anyone: this must never act as markup. See also tools/checks/hostile.py.
const HOSTILE = `"'><i data-pwn=1></i><img src=x onerror=window.__pwned=1>`;

/* ---- the report, when all tests have run ---- */

document.addEventListener('DOMContentLoaded', () => {
  const { results } = TESTS;
  const failed = results.filter(r => !r.ok).length;
  const skipped = results.filter(r => r.skipped).length;
  const verdict = failed ? failed + ' of ' + results.length + ' tests failed' : 'All ' + (results.length - skipped) + ' tests passed';
  const summary = document.querySelector('#summary');
  summary.textContent = verdict + (skipped ? ', ' + skipped + ' skipped' : '') + '.';
  summary.className = failed ? 'bad' : 'good';
  for (const r of results) {
    const line = document.createElement('li');
    if (r.skipped) {
      line.className = 'skip';
      line.textContent = '– ' + r.name + ' (skipped: ' + r.skipped + ')';
    } else {
      line.className = r.ok ? 'good' : 'bad';
      line.textContent = r.ok ? '✔ ' + r.name : '✘ ' + r.name + ' — ' + r.error;
    }
    document.querySelector('#results').appendChild(line);
  }
  TESTS.done = true;
});
