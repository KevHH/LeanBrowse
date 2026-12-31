# Upgrade LeanBrowse

How to move to a newer version, for your own use or for a website that you made with LeanBrowse. Your Lean projects need no change. The [release notes](release-notes.md) say what is new.

## Replace LeanBrowse

If you use the download:

1. From the [latest release](https://github.com/KevHH/LeanBrowse/releases/latest), download the ZIP named `LeanBrowse-v…`, and unpack it into a new folder. Do not unpack it over the old one, where files that the new version no longer has would stay.
2. Open again the folders that you had opened from the page, if the project menu does not list them. v0.1.0 did not keep them. From v0.2.0 on, Chrome and Edge list them in the new folder too, and Firefox keeps them for the old folder of LeanBrowse only.
3. If you have saved copies with `tools/cache.py`, copy the folder `data/` from the old folder into the new one. If you named one `local` or `served`, save it again with another `--id`, because the page now uses these names itself.
4. If you changed `leanbrowse.config.js`, make the same changes in the new one. Do not replace the new file with the old.

If you use a clone of the repository, or have it as a submodule, check out the version that you want. Git keeps `data/` and changes that you have not committed, and stops if such a change is in the way of the new version. In the LeanBrowse folder:

```bash
git fetch --tags
git checkout v0.2.0
```

For a submodule, then commit its new version in your own repository.

A saved copy shows the project as it was when you saved it. To renew it, run `tools/cache.py` again, with the same `--id` if you gave one. Do so for every built project saved with v0.1.0: its copy lacks what v0.2.0 needs to recognise old or missing files of the compiled blueprint.

## Update a website

A website made with `tools/website.py` stays as it is until you make it again. After you have replaced LeanBrowse:

1. In your project, run `lake build :blueprint`.
2. In the new LeanBrowse folder, make the site, with your own folder names. `site` must not exist yet: if it does, give it another name first.

   ```bash
   python3 tools/website.py site ../My-Project
   ```

3. Open `site/index.html` to check it, then upload the folder `site` as before, for example [to GitHub Pages](user-guide.md#on-github-pages).

If a workflow makes your site, change the version of LeanBrowse that it uses, such as `v0.2.0` in [this one](user-guide.md#on-github-pages). Links to a result keep working as long as the name of the project's folder and the result's label stay the same.

## From v0.1.0 to v0.2.0

These changes concern websites:

| If … | then |
| --- | --- |
| your project's blueprint is not built, or is older than its code | the command writes nothing and says why. Run `lake build :blueprint`, in a workflow too, or add `--any-build`: the page then tells readers that some arrows are read from the text. |
| your site shows several projects | make a site for each. |
| you link to the documents or the example project on your site | link to [LeanBrowse's website](https://kevhh.github.io/LeanBrowse/) instead. A site now holds one project and nothing else. |
| you link to a result that has no label, in a file that starts with `module` | the link may need the result's new address, because such a result can now have [another label](reference.md#private-declarations). Select it on the new site and copy the address. |
