# Contributing

LeanBrowse is plain HTML, CSS and JavaScript, with a few Python tools. There is no build step. Change a file and reload the page.

**To report a problem**, open an issue. Its form asks for what helps. Include the tag and the first lines of the declaration that misbehaves, your browser, and what the start panel (the house button at the top right) says.

## Set up

Fork the repository on GitHub, clone your fork, and send your changes as a pull request from it.

To change the page you need a browser and an editor. To run the checks you also need Python 3.10 or newer, and Playwright, which drives a hidden browser:

```bash
python3 -m venv .venv
source .venv/bin/activate                              # on Windows: .venv\Scripts\activate
python -m pip install -r tools/requirements-dev.txt
python -m playwright install chromium
python -m playwright install firefox webkit            # for the runs in Firefox and in Safari's engine
```

On Linux, add `--with-deps` to the last two commands, which also installs the system libraries the browsers need.

Only contributors need Playwright. What users run must work without installing anything.

## Run the checks

```bash
python tools/check.py
```

It takes a few minutes and ends with `all checks passed`. A line with `FAIL` says what broke.

| Command | Checks |
| --- | --- |
| `python tools/check.py` | unit tests, a hostile project, the Python tools, a walk through the page, and a longer walk through each of your own cached copies that has a main result to walk to, one that uses at least two others and is used by one |
| `python tools/check.py --samples ../My-Project` | also a longer walk through a real project; you can name several, and at least one needs a result to walk to |
| `python tools/check.py --browser firefox`, or `--browser webkit --url http://127.0.0.1:8000/` with the folder served | a shorter run in Firefox or in Safari's engine, which blocks the maths fonts of a page opened from disk. The unit tests and the walk through a large project (your own cached copies, or `--samples`) run in full. The run leaves out most checks of the Python tools, which do not depend on the browser, and most other subjects of the page. The description at the top of `tools/check.py` marks with `*` the parts that run in Chromium only |
| open `tools/tests.html` in a browser | the unit tests alone, without Playwright; those that read real folders are skipped |

A change to the page (`index.html`, `js/`, `css/`) can work in one browser and not in another, so run the checks in all three, Chromium, Firefox and WebKit, as GitHub does.

GitHub runs the checks on Linux, on every pull request and every push to `main`, in three jobs: **Checks (Chromium)**, **Checks (Firefox)** and **Checks (WebKit, served)**. Each runs with `--samples` on [cliquefree](https://github.com/ed359/cliquefree) at a fixed commit and shows its own result, so a failure in one browser alone is plain to see (`.github/workflows/checks.yml`, in the repository on GitHub, not in a release's download).

The first job also runs the tools with Python 3.9, the oldest version they support.

## The demo site

This part is about the demo site, which is made from this repository. Its files are not in a release's download.

The workflow `.github/workflows/website.yml` builds the demo site on the first day of each month or on demand. The site holds LeanBrowse with the seven public projects, each with its licence and authors, each at the commit pinned in `DEMO` in `tools/demo_website.py`. Moving a pin forward is a change to review, because compiling a project runs its code.

Two projects, cliquefree and infinity-cosmos, are compiled so that their arrows are Lean's own. Each is compiled in a job of its own (`demo_website.py compile`), which hands over only the files of Lean's build and the compiled blueprint. They are in one JSON file, `build.json`, because GitHub's upload-artifact refuses the colons in their names.

A separate job, with a fresh checkout, fetches every project again, checks each text in that file before writing any, and puts the site together (`demo_website.py assemble`). Only then is the site published on GitHub Pages, once the owner chooses **GitHub Actions** under **Settings → Pages**. The checks build no Lean. [Design principle 2](docs/design.md#2-read-the-source-never-run-lean) says why.

The published site is a website with LeanBrowse in `demo/`. Its front page is `site.html`, and `docs.html` shows the documents of `docs/`, made from their Markdown by `tools/docs_html.py` each time the site is built, in the frame of `docs-page.html` with the website's bar at the top. The same script makes the `docs.html` of a release's download, with a plain bar that leads back to LeanBrowse.

The front page reads the title, version, abstract, authors, licence and GitHub address from `CITATION.cff`, and `docs.html` its title, version and GitHub address.

`tools/demo_website.py` makes the site, with the website's other files (`site.html`, `css/site.css`, `.github/workflows/website.yml` and `tools/checks/demo_site.py`). Where they are missing, as in a download, `check.py` skips their checks. To look at the website without compiling anything:

```bash
python3 tools/demo_website.py assemble /tmp/site --from ..   # the seven projects cloned beside LeanBrowse
python3 -m http.server -d /tmp/site --bind 127.0.0.1 8000    # then open http://127.0.0.1:8000/
```

`tools/docs_html.py` reads only the Markdown that the documents use, and stops the build at anything else.

## A release

To package a release, run `python3 tools/release.py OUT`. It makes `OUT/LeanBrowse-v<version>/` and its zip, with the version from `CITATION.cff`. They hold the files that the script lists, as last committed, and `docs.html`, made by `tools/docs_html.py`, with the page's links to the documents pointed at it.

The script checks the package before it zips it, and refuses files that are not committed. `docs.html` is never committed. `tools/checks/download.py` checks the package in each browser.

`python3 tools/release.py --sources OUT` puts into OUT, new or empty, the files of the public repository instead: those of the download as they are here, with their links to the Markdown and no `docs.html`, the files that make the download, the website’s files, `.github/workflows/checks.yml`, the form for reporting a problem (`.github/ISSUE_TEMPLATE/`) and `.gitignore`.

The documents are made into HTML only for the download and the demo site.

## The code in one page

```mermaid
flowchart TD
  files["Project files<br>(.lean, content.tex, builds)"] --> open["js/app/open.js<br>collects the files"]
  open --> parser["js/parser.js, js/parser/<br>reads them: results and links"]
  parser --> dependencies["js/graph.js<br>hides results, marks implied arrows, folds"]
  dependencies --> views["js/app/views.js<br>Map and Focus"]
  layout["js/layout.js, js/layout/<br>places boxes and lines"] --> views
  parser --> details["js/app/read.js, check.js, details.js<br>Read, To check, and the details panel"]
  text["js/text.js<br>LaTeX and Lean as HTML"] --> details
```

| Where | What |
| --- | --- |
| `index.html` | The page, and the order in which the scripts load. |
| `js/parser.js`, `js/parser/` | The reader, one file for each step. Start with `parser.js`. |
| `js/graph.js` | Questions about the links: what is shown, what leads to what. |
| `js/layout.js`, `js/layout/` | The drawing, one file for each step. [Algorithms](docs/algorithms.md) explains them. |
| `js/app.js`, `js/app/` | The page: what happens on a click. Start with `app.js`. |
| `js/edit.js`, `tools/serve.py` | Editing a project from the page. |
| `js/config.js`, `leanbrowse.config.js` | Settings and their defaults. |
| `tools/cache.py` | Cached copies. |
| `tools/website.py` | A site of one project: the page with its cached copy. |
| `tools/docs_html.py`, `docs-page.html`, `css/docs.css`, `js/docs.js` | `docs.html`: the documents as one page, for a release's download and for the website. The first two make it and are not in the download; the stylesheet and the script go with it. |
| `tools/demo_website.py`, `site.html`, `css/site.css` | LeanBrowse's own demo site. It is not in the download. |
| `tools/release.py` | Packages a release: the download and its zip, or the files of the public repository. It is not in the download. |
| `tools/check.py`, `tools/checks/` | The checks, by subject. |
| `tools/tests.html`, `tools/tests/` | The unit tests, by subject. |
| `examples/` | The example project, and its cached copy, which the page opens first when you have no cached copies of your own. |

Each file starts with what it is for. The page's scripts also say what they need and what they offer.

### The reader outside a browser

The project itself uses no Node.js, but the reader runs there:

```js
const { parseProject } = require('./js/parser.js');
const project = parseProject([{ path: 'A.lean', text: require('fs').readFileSync('A.lean', 'utf8') }]);
```

## Rules

**Keep it simple.**

- No build step, no new dependency, and no ES modules, because browsers block them in a page opened from disk.
- Write for a reader who is new to the code: short functions, whole words as names, one statement on a line, lines of up to about 120 characters, and comments that say *why*.
- A new script needs a line in `index.html`, after the files it uses, and in `tools/tests.html` if the tests need it.
- Python tools run on Python 3.9 with the standard library only.

**Test it.** A change in behaviour comes with a test in `tools/tests/` or a check in `tools/checks/`.

**Document it.** Each fact is explained in one place in [`docs/`](docs/README.md). Other places may repeat it in short. Figures come from public projects, with the commit and the date. In `docs/`, draw a diagram as an image in `docs/images/`, with a light and a dark version, as `docs/algorithms.md` does, because `docs.html` cannot show Mermaid.

### Security

A project can come from anyone, so **all its text is untrusted**.

- Pass every piece of project text through `esc()` on its way into HTML. LaTeX goes through `tex()` and Lean code through `lean()`, which do the same. All three are in [`js/text.js`](js/text.js).
- A project's own LaTeX macros reach KaTeX only through `useMacros()`, which limits them. Keep KaTeX's `trust: false`.
- Make links only to web and mail addresses.
- If you add a view, or show a new piece of a project's text, add it to the hostile project in [`tools/checks/hostile.py`](tools/checks/hostile.py). `check.py` opens that project in four ways, as a folder through the file input, as the copy that the browser keeps of it, as a cached copy and through `tools/serve.py`, and searches each view for text that became markup or ran.
- Do not loosen the content security policy in `index.html`.
- Never commit `data/`. It holds the full source of the projects you cached.

The [design principles](docs/design.md#6-treat-project-files-as-untrusted) give the reasons.

## Licence

Contributions are under the [Apache License 2.0](LICENSE), like the rest. If you add a file by someone else, add its licence file, and name it in [`NOTICE`](NOTICE).
