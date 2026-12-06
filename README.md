<div align="center">

<img src="assets/icon.png" width="96" alt="Dormant PoE Leveling Overlay logo">

# Dormant PoE Leveling Overlay

**A click-through leveling overlay for Path of Exile 2.**
It reads `Client.txt`, sees which zone you just entered, and shows your objectives, notes and XP penalty on top of the game.

</div>

<p align="center">
  <img src="docs/img/objectives.png" alt="Objectives box showing zone objectives, player level and zone level">
</p>

## Features

- **Automatic zone detection.** Reads `Client.txt` and updates the moment you enter a zone.
- **Objectives, optional objectives and notes** in three separate boxes that you can move, resize and stack.
- **Level and XP info.** Shows the zone level and whether you are being XP penalized. An optional setting shows your own level too, for example `52 | Zone lvl 53`.
- **Your own notes.** Edit any zone's text in the overlay itself, with bold, italic, underline, bullet lists, text sizes and text colors.
- **Profiles.** Keep separate sets of zone notes, for example one per build, and export or import them.
- **Weapon tools.** Hold a hotkey over an item for a damage breakdown, or for the list of bases of its class.
- **Tray app with auto-update.** Lives in the tray, updates itself from GitHub releases.
- **Safe.** It only reads a log file and draws its own window. It does not touch game memory or input.

## Getting started

1. Download the latest installer from the [Releases](https://github.com/Kagiri12/Dormant-PoE-Leveling-Overlay/releases) page, or run it from source:

   ```
   npm install
   npm start
   ```

2. Run Path of Exile 2 in **Windowed** or **Windowed Fullscreen**. Overlays cannot draw over exclusive fullscreen.
3. Right-click the tray icon, open **Settings…** and check that the `Client.txt` path is found. If it is not, use **Browse for Client.txt**. The file is in the `logs` folder of the game's install folder.

## Controls

| Key / action | Effect |
|---|---|
| `F7` | Edit zone notes. Press again to finish |
| `F8` | Move mode: drag the boxes, change opacity and size. Press again to lock |
| Hold `Alt+R` | Damage breakdown of the item under the cursor |
| Hold `Alt+T` | Bases of the hovered item's class |
| Tray icon | Same actions, plus settings, update checks and more |

All hotkeys can be changed in **Settings…**. Minimizing the settings window sends it to the tray; choose **Settings…** from the tray menu to bring it back.

<p align="center">
  <img src="docs/img/settings.png" alt="Settings window with Client.txt options on the left and hotkeys, character and display options on the right" width="720">
</p>

## Editing notes

Press `F7` to edit the notes for any zone. Pick the zone at the top, write your own objectives and finish with `F7`. Zones you have not edited keep the bundled objectives.

<p align="center">
  <img src="docs/img/edit-mode.png" alt="Edit mode with the text toolbar, recent colors, color palette and the notes editor">
</p>

### Text colors

- The **picker button** opens a palette with common colors and a **Custom…** button for any color.
- The row under the toolbar shows your **3 most recent colors**.
- A color applies to the **selected text**. With nothing selected it applies to what you type next.
- The **Text** button sets the selection, or what you type next, back to the default text color. Nothing fixed is saved, so the text follows the default.

## Profiles

Each profile is its own set of zone notes. In notes edit mode, the profile icon at the right end of the Objectives toolbar opens a list beside the box.

- Pick a profile to switch to it, or use **Add new** to make one (optionally copying the current profile).
- Drag a profile to reorder the list. Default stays on top and cannot be renamed or deleted.
- **Export** saves the current profile's notes to a file. **Import** replaces the current profile's notes with an exported file.
- Box positions and settings are shared by all profiles.

Notes for Default stay in `notes.user.json`. Other profiles are stored as `notes.profile.<id>.json` in the data folder (tray: **Open data folder**).

## Settings

| Setting | What it does |
|---|---|
| Client.txt | Where the game log is. Detected automatically, or choose it yourself |
| Hotkeys | Edit notes, move mode, weapon damage and weapon bases |
| Character name and level | Used for the XP penalty. The name is optional when you play solo |
| Show player level | Shows your level before the zone level, for example `52 \| Zone lvl 53`. Off by default |

Opacity, box positions and scale are saved in `config.json` in the data folder.

## Zone data

`data/zones.json` ships with the app. To add or fix zones without touching the app, create `zones.user.json` in the data folder using the same format. Its entries override the bundled ones.

Zones are matched by internal area id first, then by display name. To find an id, enter the zone and look for the latest line like
`Generating level 3 area "G1_1" with seed ...` in `Client.txt`, then add `"ids": ["G1_1"]`.

The bundled entries are placeholders (`"verified": false`). Fill in real objectives as you play.

## Releasing an update

Installed copies update themselves: they find the newest GitHub release, download it in the background and install it silently (on the user's "Restart and install" click, or when the app is next closed).

1. Raise `version` in `package.json` (`npm version patch` does it and keeps the lock file in step).
2. Set a GitHub token with repo access: `set GH_TOKEN=...`
3. Run `npm run release`. This builds the installer and uploads it, its `.blockmap` and `latest.yml` to a draft release tagged `v<version>`.
4. Publish that draft on GitHub.

A release without `latest.yml` cannot be used for updates. Updates do not work under `npm start`.

## Project layout

```
main.js            windows, tray, hotkeys, wiring
preload*.js        safe bridges to the renderers
src/logTailer.js   polls Client.txt, emits new lines
src/parser.js      log line to zone events
src/zoneDb.js      zone lookup (id, then name)
src/config.js      settings file
src/weapons.js     weapon damage and base data
renderer/          overlay, settings, profile and weapon UIs
data/              zone objectives and weapon bases
assets/            app and tray icons
docs/img/          README images
```

Run the tests with `npm test`.

---

*Dormant PoE Leveling Overlay is a fan-made tool. It is not affiliated with or endorsed by Grinding Gear Games.*
