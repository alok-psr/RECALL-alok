# Recall desktop release checklist

The default release is text-first. Visual search remains an optional source-run
feature until its model setup and ranking are ready. Package only the built UI,
runtime dependencies and app code. Never package a local SQLite index, selected
folders, uploads, caches or a WebView profile.

## Windows x64

The starter build script is under [packaging/windows](../packaging/windows).
Use Windows x64 with PowerShell 7, Python 3.12, Node and Inno Setup. Stage a
redistributable x64 Tesseract and Poppler payload in one directory: the three
commands used by Recall, their DLLs, `tessdata/eng.traineddata` and
`tessdata/hin.traineddata`, and a `licenses/` directory. Keep the dependency
versions, hashes and any required source-distribution information with that
payload. Do not copy a full workstation or Conda environment into the package.

```powershell
pwsh -File packaging/windows/build.ps1 -ToolsDirectory C:\RecallBuild\tools -InnoCompiler "C:\Program Files (x86)\Inno Setup 6\ISCC.exe"
```

The script builds and checks the frozen program before compiling the installer.
The installer produced by this starter recipe is unsigned and does not install
WebView2. Verify/install the Evergreen runtime on the test image. Before public
distribution, finish WebView2 detection/bootstrapper and signing.

## Linux x86_64

Target a Flatpak with a current GTK runtime that supports pywebview's GTK 3 and
WebKit2GTK 4.1 renderer. The manifest must provide those runtime dependencies,
Python app requirements, Tesseract and its language data, and Poppler tools,
plus the desktop entry, icon and metadata. Use read-only portal grants for
selected folders; check reopening and revealing a file through the host.
The recipe is in `packaging/flatpak`. A Linux beta can be published only after the exported bundle passes its install and window checks.

## Clean-machine gate (both platforms)

1. Install without dev tools, launch from the application menu, cancel the folder
   picker once, then select a disposable folder of PDFs and images.
2. Find words inside a screenshot and a scanned PDF, open the PDF preview, and
   use the native Open file and Show in folder actions.
3. Re-index after replacing and deleting files. Try a corrupt PDF and confirm
   it reports the filename without blocking other files. Restart and verify
   folder access and search history.
4. Check upgrade, uninstall, artifact hashes, and dependency notices. Publish
   the two verified installers together; do not tag a source-only build as v1.

### Build and test the Linux preview

On an x86_64 builder with Flatpak, flatpak-builder, Node and Python with pip:

```sh
bash packaging/flatpak/build.sh
flatpak install --user --reinstall .release/installers/Recall-linux-x86_64.flatpak
flatpak run io.github.alok_psr.Recall//beta --check-runtime
flatpak run io.github.alok_psr.Recall//beta
```

Use a dummy folder for the GUI test. Confirm the folder picker requests
access only to that folder and can reopen it after restart. The beta does
not require or request network access at runtime and defaults to text search.

On Arch/Hyprland, use Rofi's application mode (`rofi -show drun`).
If the entry does not appear after installing Flatpak, log out and back in
so Hyprland picks up the Flatpak export paths. For a per-user install, the
exported entry is under
`~/.local/share/flatpak/exports/share/applications/`; changing its
executable bit is not required.
