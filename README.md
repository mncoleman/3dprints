# 3D prints

Free 3D-print projects, with everything needed to build and use them: print files, sources, assembly guides and the software tools that go with them.

**Catalog:** https://3dprints.mncoleman.com

| Project | What it is |
|---|---|
| [Index card plotter](card-plotter/) | Write on 3x5 index cards with a real pen on a Bambu Lab A1. Pen holder, magnetic card holder, a browser card editor, an optional Raspberry Pi bridge and server code. |

## Layout

- `site/`: the catalog website (plain static pages). Each project has a folder with its overview, prints and assembly page, and any tools.
- `<project>/`: one folder per project with its designs, code and docs.
- `.github/workflows/pages.yml`: builds the site and each project's web tools, and deploys them to GitHub Pages.

To add a project: create `<project>/`, add an entry to `site/catalog.json` and a page folder `site/<project>/`.

## License

- Code: [MIT](LICENSE).
- Printable designs: [CC BY-NC-SA 4.0](LICENSE-designs.md).
- Third-party parts keep their own licenses (noted in each project).

Not affiliated with Bambu Lab.
