# Recall product site

A static product page, independent of the desktop application. Preview with `python3 -m http.server 8080 --directory public`. In Vercel, use the `website` project root; `vercel.json` serves `public` without a build step.

Design reference: [Superdesign, Bold Editorial Style](https://superdesign.dev/library/bold-editorial-style). The media is recorded Recall footage. The narrated quick start and the uncut recording are in [docs/media](../docs/media). See font notices in [public/licenses](public/licenses).

On release, update both installer links, the beta number, and release notes link in `public/index.html`. Feature copy distinguishes packaged OCR from the optional source-run CLIP model.
