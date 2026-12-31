"""Runs the checks for large projects on the folders named with --samples, and prints what the reader finds.

Each folder is read straight from disk into a temporary copy; nothing is copied into LeanBrowse.
"""
import json
import os
import subprocess
import tempfile

import cache
from checks.common import ask, check, copy_scripts, no_errors, open_folder, open_page, read_text
from checks.large_project import walk


def sample_checks(browser, url, folders, shots, show_links):
    with tempfile.TemporaryDirectory() as tmp:
        walked = [sample(browser, url, os.path.abspath(folder), tmp, shots, show_links) for folder in folders]
    if folders:
        check(any(walked), '--samples: the scripted walk went through %d of %d projects, at least one'
              % (walked.count(True), len(walked)))


def sample(browser, url, folder, tmp, shots, show_links):
    """The checks on one project. Returns whether the scripted walk went through it."""
    if not os.path.isdir(folder):
        check(False, '--samples: %s is not a folder' % folder)
        return False
    # the full walk needs an address of its own, which an opened folder does not get, so the folder
    # is read by cache.py into a temporary copy, and the copy is checked against the opened folder
    name = os.path.basename(folder)
    key = 'sample-' + cache.default_key(name)
    out = os.path.join(tmp, key)
    try:
        saved = cache.save(folder, key, out)
    except SystemExit as e:                       # Verso, no import of Architect, past a limit, or a broken
                                                  # leanbrowse.config.js: it says which
        check(False, '--samples: %s' % e)
        return False
    print('sample · %s at %s' % (name, commit_of(folder)))
    scripts = copy_scripts(out, key)
    page, errors = open_page(browser, url + '#' + key + '/map', scripts=scripts)
    cached, stats, graph = ask(page, 'snapshot'), ask(page, 'readerStats'), ask(page, 'resultsAndLinks')
    page.close()
    if browser.browser_type.name == 'webkit' and (saved['built'] or saved['compiled']):
        # WebKit's file input leaves out .lake, where the build is
        print('  note WebKit does not hand over the build: “Open a folder…” is compared with a copy without it')
        page, _ = open_page(browser, url + '#' + key + '/map', scripts=without_build(scripts, out))
        cached = ask(page, 'snapshot')
        page.close()
    page, folder_errors = open_page(browser, url)
    open_folder(page, folder)
    opened = ask(page, 'snapshot')
    page.close()
    check(cached == opened,
          '“Open a folder…” reads it exactly as the copy the checks below use (%d results)' % stats['results'])
    no_errors(errors + folder_errors)

    print_stats(stats)
    compare_with_exported_graph(folder, graph, show_links)
    project = {'id': key, 'title': name}
    if walk(browser, url, project, 'light', shots, scripts):
        walk(browser, url, project, 'dark', shots, scripts)
        return True
    print('  (no main result that uses two others and is used by one: the scripted walk was skipped)')
    return False


# Loaded after a copy, takes Lean's build and the compiled blueprint out of it
WITHOUT_BUILD = '''for (const copy of Object.values(LEANBROWSE_DATA)) {
  copy.files = copy.files.filter(file => !file.path.split('/').includes('.lake'));
}'''


def without_build(scripts, out):
    """The scripts of a copy, with one more that leaves out its build."""
    path = os.path.join(out, 'without-build.js')
    with open(path, 'w', encoding='utf-8') as f:
        f.write(WITHOUT_BUILD)
    return [*scripts, path]


def commit_of(folder):
    """The commit a folder is checked out at, so that numbers can say what they were measured on."""
    def git(*arguments):
        run = subprocess.run(['git', '-C', folder, *arguments], capture_output=True, text=True)
        return run.stdout.strip() if run.returncode == 0 else None
    commit = git('rev-parse', '--short=8', 'HEAD')
    if not commit:
        return 'not a git checkout'
    is_changed = git('status', '--porcelain', '--untracked-files=no')
    return commit + (' with uncommitted changes' if is_changed else '')


def print_stats(stats):
    print('  note mode %(mode)s; %(declarations)d declarations, %(untagged)d untagged; '
          '%(results)d results drawn (%(titled)d titled, %(withStatement)d with statement, '
          '%(withProof)d with proof text)' % stats)
    share = '%d%%' % round(100.0 * stats['linksBetweenFiles'] / stats['links']) if stats['links'] else '–'
    print('  note %d links, %d between files (%s);' % (stats['links'], stats['linksBetweenFiles'], share),
          '%(cited)d cited in prose, %(citedFound)d of them also found by the scan; %(warnings)d warnings' % stats)
    kinds = ', '.join('%s %d' % item for item in sorted(stats['kinds'].items()))
    unplaced = ''
    if stats['unplaced'] is not None:
        unplaced = '; “Not placed in the blueprint” holds %d results' % stats['unplaced']
    print('  note kinds %s; %d top-level groups%s' % (kinds, len(stats['groups']), unplaced))


# ---------------------------------------------------------------- comparison with a project's own graph

def compare_with_exported_graph(folder, graph, show_links):
    """Compare the reader's links with a project's own exported graph, where it has one.

    formal-mathfin commits docs/blueprint_nodes.json, written by its own exporter from LeanArchitect's
    proof-term inference: entries with label, name and uses (labels). It is that project's format, used
    here as a test oracle only. A link the reader finds through results that the exported graph lacks counts
    as a link between the matched ones at its ends.
    """
    path = os.path.join(folder, 'docs', 'blueprint_nodes.json')
    if not os.path.exists(path):
        return
    entries = json.loads(read_text(path))
    label_of = match_results(entries, graph['results'])
    found_links = links_between(label_of, graph['links'])
    true_links = {(entry['label'], used) for entry in entries for used in entry.get('uses') or []}
    true_links = {(user, used) for user, used in true_links if user != used}
    correct = len(found_links & true_links)
    print('  note ground truth in docs/blueprint_nodes.json: %d results, %d links; the reader matched %d results'
          % (len(entries), len(true_links), len(label_of)))
    print('  note links between them: %d correct, %d missed, %d extra'
          % (correct, len(true_links) - correct, len(found_links) - correct))
    if show_links:
        for label in sorted({entry['label'] for entry in entries} - set(label_of.values())):
            print('       not matched: %s' % label)
        for user, used in sorted(true_links - found_links):
            print('       missed: %s -> %s' % (user, used))
        for user, used in sorted(found_links - true_links):
            print('       extra:  %s -> %s' % (user, used))


def match_results(entries, results):
    """The reader's results that the exported graph also has: {number: label}, each label once."""
    labels = {entry['label'] for entry in entries}
    label_of_name = {entry['name']: entry['label'] for entry in entries}
    label_of = {}
    for number, (label, name) in enumerate(results):
        if label not in labels:
            label = label_of_name.get(name)
        if label and label not in label_of.values():
            label_of[number] = label
    return label_of


def links_between(label_of, links):
    """The links between the results in `label_of`, as (user, used): direct, or through results outside it."""
    uses = {}
    for link in links:                            # [user, used, …]
        uses.setdefault(link[0], []).append(link[1])
    found = set()
    for start, label in label_of.items():
        seen, waiting = {start}, list(uses.get(start, []))
        while waiting:
            number = waiting.pop()
            if number in seen:
                continue
            seen.add(number)
            if number in label_of:
                found.add((label, label_of[number]))
            else:
                waiting.extend(uses.get(number, []))
    return found
