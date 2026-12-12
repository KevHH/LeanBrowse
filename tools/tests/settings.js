/* LeanBrowse tests: settings files (js/config.js, leanbrowse.config.js), and how the reader uses them (js/parser.js).
 * The helpers are in tools/tests.js. */
'use strict';

test('security: settings refuse docs.base unless it is an https:// address, docs in a project, and names that are not settings, such as __proto__', () => {
  const bad = C.resolve([['leanbrowse.json', '{ "docs": { "base": "javascript:alert(1)//" }, "__proto__": { "view": { "theme": "dark" } }, "view": { "__proto__": { "start": "read" }, "constructor": "x" } }']]);
  assert.equal(bad.config.docs.base, C.DEFAULTS.docs.base);
  assert.equal(bad.config.view.start, 'map');
  assert.equal(Object.getPrototypeOf(bad.config.view), Object.prototype, 'no prototype is replaced');
  assert.equal(({}).view, undefined, 'and nothing is added to every object');
  assert.deepEqual(bad.problems.map(x => x.replace(/^leanbrowse\.json: /, '')), ['“docs” can be set only in leanbrowse.config.js, in the LeanBrowse folder, not in a project', '“__proto__” is not a setting', '“view.__proto__” is not a setting', '“view.constructor” is not a setting']);
  const notWeb = C.resolve([['leanbrowse.config.js', { docs: { base: 'javascript:alert(1)//' } }]]);
  assert.equal(notWeb.config.docs.base, C.DEFAULTS.docs.base);
  assert.deepEqual(notWeb.problems, ['leanbrowse.config.js: “docs.base” must be a web address starting with https://']);
  // the page may fetch only from itself or https: addresses (connect-src in index.html), and the online index comes
  // from docs.base
  const plain = C.resolve([['leanbrowse.config.js', { docs: { base: 'http://localhost:8080/docs' } }]]);
  assert.equal(plain.config.docs.base, C.DEFAULTS.docs.base, 'an http:// address is refused, even on this computer');
  assert.deepEqual(plain.problems, ['leanbrowse.config.js: “docs.base” must be a web address starting with https://']);
  assert.equal(C.resolve([['leanbrowse.config.js', { docs: { base: 'https://localhost:8443/docs' } }]]).config.docs.base, 'https://localhost:8443/docs/', 'a docs site on this computer is fine over https');
});

test('settings: each file overrides the one below it, setting by setting', () => {
  const before = JSON.stringify(C.DEFAULTS);
  const { config, problems } = C.resolve([
    ['leanbrowse.config.js', { view: { palette: 'vivid', theme: 'dark' }, skipFolders: ['.lake', 'old'], docs: { base: 'https://example.org/docs' } }],
    ['leanbrowse.json', '{ "view": { "palette": "grey" }, "paths": { "content": "notes/outline.tex" } }'],
    ['a file that does not exist', undefined],
  ]);
  assert.deepEqual(problems, []);
  assert.equal(config.view.palette, 'grey', 'the project file wins over the shared file');
  assert.equal(config.view.theme, 'dark', 'the shared file wins over the default');
  assert.equal(config.view.colorBy, 'chapter', 'a setting no file mentions keeps its default');
  assert.equal(config.paths.content, 'notes/outline.tex');
  assert.equal(config.paths.web, 'blueprint/src/web.tex', 'the other paths of the group are untouched');
  assert.deepEqual(config.skipFolders, ['.lake', 'old'], 'a list replaces the default list');
  assert.equal(config.docs.base, 'https://example.org/docs/', 'the docs address gets its closing slash');
  assert.equal(JSON.stringify(C.DEFAULTS), before, 'the built-in defaults are not altered');
  assert.deepEqual(C.resolve([]).config, C.DEFAULTS);
});

test('settings with a mistake are reported and skipped; the rest of the file still applies', () => {
  const { config, problems } = C.resolve([['leanbrowse.json', { view: { palette: 'rainbow', theme: 'dark', colour: 'red', simplifyLinks: 'no' }, paths: 'notes', skipFolders: 'tmp', speed: 3 }]]);
  assert.equal(config.view.theme, 'dark');
  assert.equal(config.view.palette, 'classic');
  assert.equal(config.view.simplifyLinks, false);
  assert.deepEqual(config.paths, C.DEFAULTS.paths);
  assert.deepEqual(config.skipFolders, C.DEFAULTS.skipFolders);
  assert.equal(problems.length, 6);
  assert.match(problems[0], /^leanbrowse\.json: “view\.palette” must be one of classic, vivid, distinct, grey$/);
  assert.match(problems.join('\n'), /“view\.colour” is not a setting/);
  assert.match(problems.join('\n'), /“view\.simplifyLinks” must be true or false/);
  assert.match(problems.join('\n'), /“paths” must be a \{ … \} group/);
  assert.match(problems.join('\n'), /“skipFolders” must be a list of names in quotes/);
  assert.match(problems.join('\n'), /“speed” is not a setting/);
  const broken = C.resolve([['leanbrowse.json', '{ "view": { "theme": "dark" }, }']]);
  assert.deepEqual(broken.config, C.DEFAULTS, 'a file that is not valid JSON changes nothing');
  assert.match(broken.problems[0], /^leanbrowse\.json: not valid JSON, so the whole file is ignored/);
});

test('the parser reads the outline and the supporting list from the paths in the settings', () => {
  const files = [
    lean('Lib/A.lean', '@[blueprint (statement := /-- s -/)]\ndef a : Nat := 1\n'),
    lean('old/B.lean', '@[blueprint (statement := /-- s -/)]\ndef b : Nat := 2\n'),
    { path: 'notes/outline.tex', text: '\\chapter{From notes}\n\\inputleanmodule{Lib.A}\n' },
    { path: 'blueprint/src/content.tex', text: '\\chapter{From the usual place}\n\\inputleanmodule{Lib.A}\n' },
    { path: 'notes/supporting.json', text: '{ "collapsed": { "a": "Routine." } }' },
  ];
  const usual = P.parseProject(files);
  assert.deepEqual(names(usual), ['a', 'b']);
  assert.equal(usual.tree.children[0].title, 'From the usual place');
  const { config } = C.resolve([['leanbrowse.json', { paths: { content: 'notes/outline.tex', supporting: 'notes/supporting.json' }, skipFolders: ['old'] }]]);
  const p = P.parseProject(files, { config });
  assert.deepEqual(names(p), ['a'], 'a folder named in skipFolders is left out');
  assert.equal(p.tree.children[0].title, 'From notes');
  assert.equal(p.nodes[0].supporting, 'Routine.');
  const none = P.parseProject(files, { config: C.resolve([['leanbrowse.json', { paths: { content: '' } }]]).config });
  assert.equal(none.stats.mode, 'annotated', 'an empty path means the project has no such file');
});

test('a project folder with its own leanbrowse.json is read with those settings', () => {
  const { files, own, problems } = FIX('configured');      // collected against a LeanBrowse folder that has no leanbrowse.config.js
  assert.deepEqual(problems, []);
  assert.equal(JSON.parse(own).view.start, 'read', 'the text of the project file is handed back, to travel with the cached copy');
  const { config } = C.resolve([[C.PROJECT_FILE, own]]);
  assert.deepEqual([config.view.start, config.view.detail, config.view.colorBy, config.view.theme], ['read', 'supporting', 'kind', 'auto']);
  assert.deepEqual(files.map(f => f.path), ['Lib/A.lean', 'notes/outline.tex', 'notes/remark.tex', 'notes/supporting.json'], 'the TeX files beside the outline are read too');
  const p = P.parseProject(files, { config });
  assert.deepEqual(names(p), ['a', 'a_eq', 'a_pos']);
  assert.equal(p.tree.children[0].title, 'Configured');
  assert.equal(p.nodes[2].supporting, 'Routine.');
  assert.equal(FIX('first-project').own, null, 'a project without the file has no layer of its own');
});

test('the leanbrowse.config.js shipped beside index.html holds only settings that exist', () => {
  assert.deepEqual(C.resolve([[C.REPO_FILE, window.LEANBROWSE_CONFIG]]).problems, []);
});
