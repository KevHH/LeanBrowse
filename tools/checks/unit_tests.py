"""Runs the unit tests in tools/tests.html, and checks that tools/cache.py reads settings as the page does.

The page cannot read folders by itself, so the tests that need real projects get their files from here.
"""
import os

import cache
from checks.common import EXAMPLE, FIXTURES, ROOT, ask, check, new_page, no_errors, read_text, wait_until, watch


def project_files(folder, settings_folder=ROOT):
    """A project as tools/cache.py reads it, with the leanbrowse.config.js in `settings_folder`."""
    paths, skip, own, problems = cache.read_settings(folder, settings_folder)
    return {'files': cache.collect(folder, paths, skip), 'own': own, 'problems': problems}


def unit_tests(browser, tests_url):
    print('unit tests · tools/tests.html')
    fixtures = {
        'first-project': project_files(EXAMPLE),
        'core-build': project_files(os.path.join(FIXTURES, 'core-build')),
        'core-build-v6': project_files(os.path.join(FIXTURES, 'core-build-v6')),
        'module-build': project_files(os.path.join(FIXTURES, 'module-build')),
        'compiled': project_files(os.path.join(FIXTURES, 'compiled')),
        # with no shared settings: there is no leanbrowse.config.js in that folder
        'configured': project_files(os.path.join(FIXTURES, 'configured'), settings_folder=FIXTURES),
    }
    page = new_page(browser)
    errors = watch(page, console=True)
    page.add_init_script('window.FIXTURES = ' + cache.as_script(fixtures) + ';')
    page.goto(tests_url)
    wait_until(page, 'testsAreDone', timeout=30000)
    results = ask(page, 'testResults')
    for result in results:
        note = ''
        if not result['ok']:
            note = ' — ' + result['error']
        elif result.get('skipped'):
            note = ' — skipped: ' + result['skipped']
        check(not note, result['name'] + note)
    loaded = page.evaluate("[...document.scripts].map(script => script.getAttribute('src'))")
    files = ['tests/' + name for name in os.listdir(os.path.join(ROOT, 'tools', 'tests')) if name.endswith('.js')]
    missing = sorted(set(files).difference(loaded))
    check(results and files and not missing, 'tools/tests.html loads each of the %d files of tools/tests/%s'
          % (len(files), ': not ' + ', '.join(missing) if missing else ''))
    no_errors(errors)
    same_settings(ask(page, 'settings'))
    page.close()


def same_settings(page_side):
    print('tools/cache.py reads settings as the page does')
    check(cache.DEFAULT_PATHS == page_side['paths'] and cache.DEFAULT_SKIP == page_side['skip'],
          'its built-in paths and skipped folders equal those in js/config.js')
    check(cache.read_js_settings(read_text(ROOT, cache.REPO_FILE)) == page_side['shipped'],
          'it reads leanbrowse.config.js to the same values as the browser does')

    sample = '''/* c */ window.LEANBROWSE_CONFIG = { a: 'it\\'s "x"', // note
 list: ['p', "q",], group: { on: true, n: 2, }, };'''
    check(cache.read_js_settings(sample) == {'a': 'it\'s "x"', 'list': ['p', 'q'], 'group': {'on': True, 'n': 2}},
          'comments, single quotes, unquoted names and trailing commas are understood')

    start = 'window.LEANBROWSE_CONFIG = '
    for bad in (start + '{ a: someName };', start + '{ a: 1 + 2 };', 'var x = 1;'):
        try:
            cache.read_js_settings(bad)
            check(False, 'a value that is not plain, or a text without the settings, is refused: ' + bad)
        except ValueError:
            check(True, 'a value that is not plain, or a text without the settings, is refused, not guessed: ' + bad)
