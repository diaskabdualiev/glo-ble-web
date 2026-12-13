# Deploy to GitHub Pages

The site is plain static files at the repository root — no build step.

## 1. Create the repository (once, in the browser)

<https://github.com/new>

- Owner: `diaskabdualiev`, name: `glo-ble-web`
- Public
- **Do not** add a README, .gitignore or license (they are already here)

## 2. Push (SSH)

```bash
cd ~/projects/glo-ble-web
git remote add origin git@github.com:diaskabdualiev/glo-ble-web.git
git push -u origin main
```

## 3. Turn on Pages

Repository → **Settings → Pages**

- Source: **Deploy from a branch**
- Branch: **main**, folder **/ (root)** → Save

After a minute the site is at <https://diaskabdualiev.github.io/glo-ble-web/>
(HTTPS is required by Web Bluetooth and GitHub Pages provides it).

The `.nojekyll` file makes Pages serve the files as they are.

## 4. Check

- Open the URL in Chrome on Android → connect your glo → charts appear.
- The **Actions** tab shows the `test` workflow passing (`node --test 'test/*.test.mjs'`).
- Optional: About → Website → paste the Pages URL; Topics: `web-bluetooth`, `ble`,
  `reverse-engineering`, `pwa`.

## Updating

After changing any file listed in `sw.js`, bump `VERSION` in `sw.js`, so installed copies
pick up the new files. Then commit and `git push`.
