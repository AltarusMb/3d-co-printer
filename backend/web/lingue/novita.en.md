# What's new

Changes to the app, newest first. Earlier versions are described in the Italian change log.

## 1.7.0 — 30 December 2026

### Changed
- **New look, in the colours of the Spoolcrew logo.** Lighter background, white cards, rounded buttons, clearer headings, a light
  menu. Teal marks active choices and links; orange stays for the main buttons. The dark theme follows the same style. Pages,
  buttons and data are where they were.
- **The Spoolcrew logo in the app**: on the sign-in page, in the computer menu and at the bottom of pages, next to the version.
  Your group's name and cover picture stay in place.
- A group without a cover picture sees the large logo instead of the plain background (Settings → Appearance to add your own).

## 1.6.0 — 30 December 2026

### Changed
- **The project is now called Spoolcrew.** New icon: a spool with three people in place of the filament. "Spoolcrew" is also
  the name under the phone icon and in the browser tab. Your group's name inside the app, cover picture, data and accounts
  don't change.
- On a phone the icon may take a few days to update. If the old one stays, remove the app from the Home screen and add it
  again: your data is on the server.

### Good to know
- If you installed the app from the public image, change the `image:` line in your compose file to
  `ghcr.io/spoolcrew/spoolcrew`: the old address no longer receives updates. The `dati` folder stays the same.

## 1.5.0 — 29 December 2026

### Added
- **The app in English.** The language follows your phone or computer: Italian if that's its language, English otherwise.
  Change it in Settings → Your account or on the sign-in page; it applies to that device only.
- Dates, amounts, error messages, the Excel export and the monthly report are in English too. The figures are the same.
  Titles, notes and names written by members stay as they are.

### Fixed
- First start of a new group: the field for the other members' names was squeezed by the colour field.
- 3D viewer: dragging left or right turned the model the wrong way; now it follows your finger.
- 3D viewer on a computer: the scroll bar of the page underneath stayed visible.

## 1.4.0 — 29 December 2026

### Added
- **View in 3D**: `.3mf` files in a print can be viewed in 3D, on phones too. One finger rotates, two fingers move and zoom,
  double tap goes back to the initial view. The Back button closes the model, not the page.
- Sliced `.gcode.3mf` files are rebuilt from the toolpath, with filament colours and size. A slider shows the print
  **layer by layer**; supports and the prime tower can be switched on.
- Project files show the original shape: choose the plate, show or hide parts.
- **Open a 3D file** (Archive): look at a `.3mf` on your device without uploading it.

### Fixed
- **Accounts, only with the rule "The purchase is split equally straight away"**: a print for everyone charged again for
  filament already split when bought. With that rule, balances change.
- The statement lists prints of the same day by time.
