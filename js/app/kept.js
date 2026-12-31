/* The copies of opened folders that this browser keeps, so that they are in the project menu after a reload too.
 *
 * They are in the browser's own storage (IndexedDB), in two tables, both by id: what the menu says of each folder, and
 * the text of its files, which is read only when the folder is opened. open.js then reads those files as it reads a
 * folder just chosen. A site of one project (isSite) opens no folder, and does not touch the storage.
 *
 * What is stored is as untrusted as a project's files: another page may have written it, such as any HTML file on the
 * disk when the page is opened from there. So its shape is checked, and its size is limited as that of a folder is.
 *
 * Needs: shared.js, js/config.js; once the page runs, also fillProjectMenu() of app.js, which loads after it.
 * Offers: what it puts on `app`, listed at the end.
 */
(function () {
  'use strict';
  const app = window.LeanBrowse;
  const Config = window.LeanBrowseConfig;
  const DATABASE = 'leanbrowse-folders', MENU = 'menu', FILES = 'files';
  const MOST_LISTED = 500;                       // folders in the menu
  const LONGEST = 1000;                          // characters of a title or a name

  /** Do something with those tables: `use` is given them and returns a request. A promise of its result, once all of it
   *  is done. It fails if the browser has no storage, refuses it, as some private windows do, or has no room. */
  function inStorage(mode, tables, use) {
    return new Promise((resolve, reject) => {
      if (app.isSite) throw new Error('a site of one project keeps no folders');
      const opening = indexedDB.open(DATABASE, 1);
      opening.onupgradeneeded = () => {
        for (const table of [MENU, FILES]) opening.result.createObjectStore(table, { keyPath: 'id' });
      };
      opening.onerror = () => reject(opening.error);
      opening.onsuccess = () => {
        const database = opening.result;
        const end = (settle, value) => {
          database.close();                      // an open one would hold up a later version of the page
          settle(value);
        };
        try {
          const work = database.transaction(tables, mode);
          const request = use(...tables.map(table => work.objectStore(table)));
          work.oncomplete = () => end(resolve, request.result);
          work.onabort = () => end(reject, work.error);
        } catch (e) {                            // tables that this page did not make
          end(reject, e);
        }
      };
    });
  }

  const isText = value => typeof value === 'string' && value.length <= LONGEST;
  const isTime = value => typeof value === 'number' && Math.abs(value) <= 8.64e15;       // what a Date can hold
  const isEntry = entry => !!entry && [entry.id, entry.title, entry.folder].every(isText) && isTime(entry.at) &&
    /^local\.[0-9a-f]{16}$/.test(entry.id);

  /** Look up which folders are kept, for the menu: app.kept, and app.hasKept, whether there is anything to clear. */
  async function listKept() {
    const found = await inStorage('readonly', [MENU], menu => menu.getAll(null, MOST_LISTED)).catch(() => []);
    const kept = found.filter(isEntry).map(({ id, title, folder, at }) => ({ id, title, folder, at }));
    if (JSON.stringify(kept) === JSON.stringify(app.kept) && app.hasKept === !!found.length) return;
    Object.assign(app, { kept, hasKept: !!found.length });
    app.fillProjectMenu();
  }

  /** What the menu says of an opened folder. The name of the Lake package tells apart folders that are all called lean. */
  function menuEntry({ id, name, at }, { title, packageName }) {
    const folder = packageName && packageName !== name ? `${name} (${packageName})` : name;
    return { id, title: title.slice(0, LONGEST), folder: folder.slice(0, LONGEST), at };
  }

  /** Keep a copy of a folder, in place of the one with the same id, unless another tab has read the folder later. `meta`:
   *  that of its project. */
  function keepCopy(source, meta) {
    const { id, name, own, files, lakeLeftOut, at } = source;
    return inStorage('readwrite', [FILES, MENU], (texts, menu) => {
      const request = menu.get(id);
      request.onsuccess = () => {
        const kept = request.result;
        if (isEntry(kept) && kept.at > at && kept.at <= Date.now()) return;      // a time to come is no time of reading
        try {
          texts.put({ id, name, own, files, lakeLeftOut, at });
          menu.put(menuEntry(source, meta));
        } catch {                                // tables that this page did not make: keep neither
          request.transaction.abort();
        }
      };
      return request;
    });
  }

  /** The copy with this id, as a source without its settings (open.js), or undefined if there is none. Throws if it is
   *  not as keepCopy() writes it, or is past one of Config.LIMITS. */
  async function readCopy(id) {
    const copy = await inStorage('readonly', [FILES], texts => texts.get(id));
    if (!copy) return undefined;
    const { name, own = '{}', at } = copy, files = [];
    const mustBe = isRight => { if (!isRight) throw new Error('not a copy that this page wrote'); };
    mustBe(isText(name) && typeof own === 'string' && isTime(at) && Array.isArray(copy.files));
    const budget = Config.readingBudget(name);
    budget.check(Config.PROJECT_FILE, own.length);
    for (const file of copy.files) {
      mustBe(file && typeof file.path === 'string' && typeof file.text === 'string' && isTime(file.mtime));
      const { path, text, mtime } = file;
      budget.look();
      budget.enter(Config.folderOf(path));
      budget.take(path, text.length);
      files.push({ path, text, mtime });
    }
    return { id, name, own: copy.own, files, lakeLeftOut: copy.lakeLeftOut === true, at };
  }

  const removeCopies = () => inStorage('readwrite', [FILES, MENU], (texts, menu) => {
    texts.clear();
    return menu.clear();
  });

  Object.assign(app, { kept: [], hasKept: false, listKept, menuEntry, keepCopy, readCopy, removeCopies });
})();
