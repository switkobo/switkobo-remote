# Switkobo Remote design

This record describes what ships. Line references are to `web/public/style.css` at commit 375908a unless another file is named. The visual direction and its sources are in the [mood board](docs/design/moodboard.md).

## Context
The phone sits in the viewer's hand while the TV is the main screen. Keep the controller calm in a dim room. Use the real poster as the visual focus. Give a viewer who already picked a title a direct route back to playback.

The web app has three surfaces with their own tokens: the remote and its settings, Cinema (the `cast` sheet, entered from the Cinema and Play on TV buttons), and the receiver page shown on a browser screen. The Windows Server Manager is a separate desktop surface.

## Typefaces
- Remote, settings and general sheets use the system stack `-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif` at a 17px root size (line 6).
- Cinema and the Play on TV entry use locally hosted Manrope, a variable font loaded for weights 200 to 800, with a base weight of 550 (lines 1097 to 1098). Headings run 700 to 800 with negative tracking of about -0.03em to -0.05em.
- The receiver loads the same Manrope file under the family name `Screen` at 600 (`web/public/screens.css` lines 1 and 10).
- Search and text inputs in Cinema are 16px so iOS does not zoom on focus (lines 685 to 722, 1022).
- DM Sans and Barlow Condensed are no longer used by any rule. Their files are still shipped; see Known inconsistencies.

## Colour
Remote and settings follow the system appearance, with a manual override through `data-theme` (lines 6 to 8 and 17 to 33).

| Role | Dark | Light |
| --- | --- | --- |
| Canvas `--bg` | #121212 | #f4f4f4 |
| Control `--surface` | #292929 | #fcfcfc |
| Pad `--pad` | #232323 | #f8f8f8 |
| Text `--text` | #f3f3f3 | #1c1c1c |
| Supporting text `--muted` | #bcbcbc | #606060 |
| Accent `--accent` | #eeeeee | #262626 |
| Border `--border` | #444444 | #cccccc |
| Danger `--danger` | #ffb4ac | #a12a27 |

Cinema is always dark and has two themes. Which one shows is decided by `personalCinema()` in `web/public/library.js` line 843: the personal theme when a TMDB catalogue is configured and the library is available, the classic theme otherwise.

| Role | Classic (lines 1001 to 1005, 1209 to 1212) | Personal (line 1536) |
| --- | --- | --- |
| Canvas | #0b0b0d | #101013 |
| Control | #1b1b20 | #1b1b20 |
| Text | #fffefa | #faf8f5 |
| Supporting text | #b9b9c1 | #b9b9c1 |
| Accent | #ffd36a gold | #ffca92 peach |
| Primary button | Accent fill, #1a1409 text | #fff2e2 cream fill, #201811 text |
| Danger | #ffada7 | #ffada7 |

The accent marks the current tab, ratings, progress and playback actions. The receiver uses #101013, #faf8f6 text, #c4c3ca supporting text and a #ffe4c5 button (`screens.css` lines 10 to 13).

## Shape, spacing and targets
- There is no spacing or radius token scale. Values are set per component. The most used radii are 50% for round controls, 16px, 12px, 18px and 14px; sheets use 28px (24px in Cinema) and the remote pads 32px.
- The remote shell is at most 460px wide with 20px side padding (line 34). Cinema uses a 20px inset, `--pad` (line 1210).
- Controls are 44px high or more in almost all cases; base buttons are 52px (line 9). Exceptions are listed under Known inconsistencies.
- Cinema is borderless. Groups are separated by space, tone and artwork (line 1208). The personal theme adds 1px hairline dividers at 8 to 13 percent white between list sections (for example lines 2093, 2161, 2268).
- Keyboard focus shows a 2px accent outline in Cinema (line 1327) and a 3px accent outline elsewhere (line 9).

## Icons
One family: 24px grid, 2px stroke (a few project icons use 1.6 or 1.8), round caps and joins, loaded as SVG files from `web/public/icons/`. 38 files are unmodified Lucide icons (v0.468.0, ISC, licence in the folder). The 49 `cinema-*` files and `phone.svg` are project drawings on the same grid, with filled shapes for transport controls and active tabs. Service logos in `web/public/brands/` are trademarks used as labels, not icons. A film, series or TV icon stands in when artwork is missing.

## Layout
**Remote.** A single screen locked to the viewport: device name and connection state, a circular directional dial or touchpad, then volume, playback and shortcut keys kept low for the thumb (lines 15 to 150). Settings is a full page.

**Sheets.** Secondary tasks open in one `dialog` as a bottom sheet, at most 460px wide and 88svh high, with a sticky title and a round close button. From 600px wide it is centred (lines 662 to 681). Cinema uses the same dialog at 95svh with its own tokens.

**Classic Cinema.** Four text-and-icon tabs in a row at the top: Browse, Search, History, Data usage (`library.js` line 33, style lines 1111 to 1114). The current tab is gold. A two-column feature puts the title left and the poster right at up to 43 percent width, with the poster blurred behind it under a dark gradient (lines 1064 to 1066, 1234 to 1245). Feature titles are uppercase Manrope 600 (line 1106). Horizontal rows let the next poster show at the edge (line 798). The player shows the feature card, a 76px round accent play and pause button between rewind and forward, and a row of secondary text actions (lines 584 to 587, 916 to 918).

**Personal Cinema.** A bottom tab bar with icon above label: Discover, Services, My list, History (`library.js` line 844, style lines 1542 to 1553). Search and the profile picker sit in the header. Discover paints artwork under the status bar, followed by poster rails, service shortcuts and resume cards (lines 1594 to 1628). Title detail, the opening screen and the player are immersive: full-bleed artwork fading into the canvas, sentence-case Manrope 800 titles (lines 1491, 1825). The player is a deck: a tall volume pill on the left and a two-by-two grid of raised transport keys on the right (lines 2445 to 2449).

**Receiver.** Full-screen video on black. Idle state is a centred message on #101013 with a warm radial glow. Tools fade in over the bottom edge when the screen is woken or focused (`screens.css` lines 15 to 26).

**Server Manager.** A WPF window in Segoe UI 14 SemiBold on #101113 with a #1B1C1F sidebar, #B6F68B green for the mark, primary action and charge bar, and 6 to 8px corners (`manager/Main.xaml`).

## Motion
Shared tokens: `--motion-quick` 140ms, `--motion-enter` 300ms, `--motion-exit` 170ms, `--ease-settle` cubic-bezier(.16,1,.3,1), `--ease-leave` cubic-bezier(.4,0,1,1) (lines 742 to 745). Buttons settle over 180ms and press in 65ms. Sheets, tab changes and the personal Cinema drag gestures are animated from script through `window.remoteMotion` (`web/public/app.js` line 159).

With reduced motion, all CSS transitions and animations are removed (lines 12, 147, 272 to 274, 769 to 772). Script checks the same preference before every animation and drag, and settles any running motion when the preference changes (`app.js` lines 20, 63, 202; `cinema.js` lines 14 to 158). Later Cinema motion is declared only inside `prefers-reduced-motion: no-preference` blocks.

## Behaviour
Tapping a title previews it. A separate play button resumes a saved entry at its checkpoint. Offer a server change in the context of the failed title. Selecting a local file is reversible until Play on TV. Keep private file names out of history and logs. Keep the transfer cancellable while sending and show only available controls on the player.

Lead with the title. Keep metadata below it and use whitespace to separate details. Avoid eyebrow labels.

## Known inconsistencies
These are in the shipped code. They are recorded here, not resolved.

1. **Unused fonts are still shipped and precached.** `web/public/fonts/dm-sans.woff2` and `barlow-condensed.woff2` are listed in `web/public/service-worker.js` line 2, but no CSS rule references either family.
2. **Manrope is declared with and without a fallback.** Some rules use `"Manrope", system-ui, sans-serif` (lines 1098, 1187, 1489) and many use bare `Manrope` (for example lines 848, 1656, 1765, 2033). `screens.css` line 1 registers the same file again as `Screen`, without a weight range or `font-display`.
3. **Classic Cinema tokens are defined twice with different values.** Canvas #0c0c0e (line 1002) is overridden by #0b0b0d (lines 304, 1210); control #1c1c20 (line 1002) by #1b1b20 (line 1210); supporting text #b9b8bf (line 1003) by #b9b9c1 (line 1210). The later values win.
4. **`--pad` has two meanings.** It is a colour on the remote (#232323, line 6; used as a background at line 1379) and a 20px length inside Cinema (line 1210).
5. **Light control colour is defined twice.** `--surface` is #fff at lines 7 to 8 and #fcfcfc at lines 22 to 33. The later value wins.
6. **Several warm tints serve the accent and primary roles.** Personal accent token #ffca92 (line 1536) sits beside hard-coded #ffd099 (line 2425), #ffce99 (line 1779), #ffdbb0 (line 1541) and #ffdaa0 (line 2687). Primary buttons use #fff2e2 (lines 2041, 2297) and #fff3e4 (line 2260); the receiver uses #ffe4c5, #ffdab2 and #ffb66d (`screens.css` lines 12, 23, 27).
7. **Two accents for one product.** Classic Cinema is gold (#ffd36a), personal Cinema is peach (#ffca92), and the active-tab icon tint is a separate filter in each (lines 1114 and 1553).
8. **Title case differs by theme.** Classic feature titles are uppercase (line 1106); personal titles are sentence case (line 1491). One small uppercase label remains in the personal player (line 2451).
9. **Focus outline weight differs.** 3px with a 4px offset on the remote (line 9), 2px in Cinema and elsewhere (lines 265, 1327, 1486). Outlines also mark selection, not only focus, at lines 1597 and 1779.
10. **Some controls are under 44px high.** 42px at lines 1622 and 1886, a 36px delay field at line 958, a 30px switch at line 169 and a 30px device name button at line 69.
11. **Reduced motion is handled in four overlapping global blocks** (lines 12, 147, 272 to 274, 769 to 772) plus per-component rules, with no single source.
12. **Dot separators appear in interface text** although this record has asked to avoid them: `web/public/library.js` line 1056 and `web/public/app.js` lines 462, 666 and 696.
13. **The feature poster is cropped.** The earlier record asked for an uncropped poster; the image uses `object-fit: cover` (line 1069).
14. **The browser theme colour is fixed** at #121212 in `web/public/index.html` line 6, which matches neither Cinema canvas.

## Review
Check 320px, 360px and 390px phone widths, both Cinema themes, light and dark on the remote, touch gestures, keyboard selection, reduced motion, no history, long titles, paused playback, unavailable streams and cancelled transfers. Keep test videos silent.
