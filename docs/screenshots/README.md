# Screenshots

Progress screenshots, newest first by filename date. Name files `YYYY-MM-DD-<area>-<what>.png`
(for example `2026-11-20-web-kids-shelf.png`). Keep each under about 500 KB; use PNG for UI.

Every UI-facing PR adds its screenshots here and embeds them in the PR description.

The screenshot tour in the top-level README and the [user guide](../guide/README.md) uses the
`*-tour-*.png` files. Refresh them from the demo build:

```sh
pnpm --filter @bookbandit/web build
pnpm --filter @bookbandit/web exec vite preview --port 4173 &
node apps/web/scripts/screenshots-docs.cjs
```

Then update the dated file names in `README.md` and `docs/guide/`.
