"""Checks that the licence files are present, unchanged and complete. They need no browser."""
import hashlib
import os

from checks.common import ROOT, check, read_text

# https://www.apache.org/licenses/LICENSE-2.0.txt as served on 2026-11-20
APACHE_SHA256 = 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30'


def licence_files():
    print('licence files · LICENSE, NOTICE, vendor/')
    with open(os.path.join(ROOT, 'LICENSE'), 'rb') as f:
        check(hashlib.sha256(f.read()).hexdigest() == APACHE_SHA256, 'LICENSE is the Apache-2.0 text, unchanged')

    notice = read_text(ROOT, 'NOTICE')
    vendor = os.path.join(ROOT, 'vendor')
    libraries = sorted(name for name in os.listdir(vendor) if os.path.isdir(os.path.join(vendor, name)))
    check(all('vendor/%s/' % name in notice for name in libraries),
          'NOTICE names every folder in vendor/ (%s)' % ', '.join(libraries))

    licences = []
    for folder, _, files in os.walk(vendor):
        for name in files:
            if name.upper().startswith(('LICENSE', 'OFL', 'COPYING')):
                licences.append(os.path.relpath(os.path.join(folder, name), ROOT).replace(os.sep, '/'))
    licences.sort()
    has_licence = all(any(path.startswith('vendor/%s/' % name) for path in licences) for name in libraries)
    check(has_licence and all(path in notice for path in licences),
          'every folder in vendor/ has a licence file, and NOTICE points to each (%s)' % ', '.join(licences))
