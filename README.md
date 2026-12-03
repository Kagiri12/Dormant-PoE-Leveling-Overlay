# PoE 2 Zone Overlay

A click-through overlay that reads `Client.txt` and shows objectives for the zone you just entered.

## Run

```
npm install
npm start
```

The game must run in **Windowed** or **Windowed Fullscreen**. Overlays cannot draw over exclusive fullscreen.

## Controls

| Key / action | Effect |
|---|---|
| F7 | Show or hide the overlay |
| F8 | Move mode: drag the panel, change size with A- / A+. Press F8 again to lock |
| Tray icon | Same actions, plus Choose Client.txt and Reload zone data |

Hotkeys, opacity, position and scale live in `config.json` in the app's data folder (tray: Open data folder).

## Client.txt location

Auto-detected in common Steam and standalone install paths. If it is not found, use the tray menu: Choose Client.txt.

## Zone data

`data/zones.json` ships with the app. To add or fix zones without touching the app, create `zones.user.json` in the data folder using the same format. Its entries override the bundled ones.

Zones are matched by internal area id first, then by display name. To find an id, enter the zone and look for the latest line like
`Generating level 3 area "G1_1" with seed ...` in Client.txt, then add `"ids": ["G1_1"]`.

The bundled entries are placeholders (`"verified": false`). Fill in real objectives as you play.

## Layout

```
main.js            window, tray, hotkeys, wiring
preload.js         safe bridge to the renderer
src/logTailer.js   polls Client.txt, emits new lines
src/parser.js      log line to zone events
src/zoneDb.js      zone lookup (id, then name)
src/config.js      settings file
renderer/          overlay UI
data/zones.json    zone objectives
```

This reads a log file and draws a separate window. It does not touch game memory or input.
"# Dormant-PoE-Leveling-Overlay" 
