# Mood board: Switkobo Remote

Status: Provisional, not yet approved by the owner

This is a retrospective record, written on 2 January 2027 from the shipped web app at commit 375908a. The references that informed the current web interface, including Cinema, were not recorded at the time, so none are claimed here. No new research was done for this record and no reference images are stored. The only attributed references in the repository's history belong to the earlier native iPhone app and are carried over below, labelled as such.

Exact tokens, line references and known inconsistencies are in [DESIGN.md](../../DESIGN.md).

## Brief
- **Audience and task:** a household watching a TV, with a phone in hand. Steer the TV with one thumb, or pick a title and play it on the TV.
- **Essential content:** the selected TV and its real connection state on the remote; the poster, title and one play action in Cinema.
- **Constraints:** a phone web app with no build step, installed to the Home Screen, used in a dim room. Touch first, with keyboard support.
- **Kept from what exists:** the whole interface. It is approved as built and this record does not change it.

## Intended feeling
Calm and low glare. The remote should feel like a familiar object that needs no reading. Cinema should feel like the film is already in the room: the artwork carries the colour and the interface stays out of its way.

## References
### Recorded for the current web app
None. The original references were not recorded.

### Carried over from the native iPhone app
These three were recorded on 31 October 2026 in `design/moodboard.html` and `docs/design-decisions.md`, for a SwiftUI remote that was removed when the project became web-only (commit f14d3a7). They are kept because the web remote still shows the same decisions. No record links them to Cinema. The original board linked the publishers' images and stored none; none are stored here.

#### Apple TV Remote
- Source: https://support.apple.com/en-ca/108778
- By: Apple
- Learn from: a generous touch surface and the selected device always in view. The web remote keeps a large dial or touchpad under the device name and connection state.
- Do not borrow: the glass styling, the exact composition, or any suggestion of Apple TV support.

#### Smart TV input methods
- Source: https://developer.samsung.com/smarttv/design/input-methods.html
- By: Samsung Developer
- Learn from: directional navigation, Select and Back as the dependable base. The web remote keeps all three as buttons, with swipes as an alternative and never the only route.
- Do not borrow: the assumption that every TV app supports remote typing or a pointer.

#### Beoremote One
- Source: https://www.bang-olufsen.com/en/int/accessories/beoremote-one
- By: Bang & Olufsen
- Learn from: a quiet tone and controls grouped by everyday use. The web remote keeps frequent controls low and less-used tools in sheets.
- Do not borrow: the hardware silhouette, the branding, or the density of small physical buttons.

The native board's palette (warm graphite #111715 with sage #bce8cb) and its SF Pro type did not carry into the web app.

## Typography
- Remote and settings: the system UI font at a 17px root, so the controller reads as part of the phone.
- Cinema: Manrope, one variable family, locally hosted. Body weight 550, headings 700 to 800 with tight negative tracking. Scale is fluid, set with `clamp()` against the viewport width so titles hold at 320px.
- Titles lead; metadata sits below in the supporting colour. No eyebrow labels.
- Open point: classic Cinema sets feature titles in uppercase, personal Cinema in sentence case.

## Palette
Contrast ratios are calculated from the shipped values against the stated background. All meet WCAG 2.2 AA for normal text (4.5:1).

**Remote, dark**

| Role | Value | Contrast |
| --- | --- | --- |
| Background | #121212 | |
| Surface | #292929 | |
| Text | #f3f3f3 | 16.9:1 on background |
| Muted text | #bcbcbc | 9.9:1 on background, 7.7:1 on surface |
| Accent | #eeeeee with #121212 text | 16.1:1 |
| Danger | #ffb4ac | 11.0:1 on background |

**Remote, light**

| Role | Value | Contrast |
| --- | --- | --- |
| Background | #f4f4f4 | |
| Surface | #fcfcfc | |
| Text | #1c1c1c | 15.5:1 on background |
| Muted text | #606060 | 5.7:1 on background |
| Accent | #262626 with #f4f4f4 text | 13.8:1 |
| Danger | #a12a27 | 6.6:1 on background |

**Cinema, always dark**

| Role | Classic | Personal |
| --- | --- | --- |
| Background | #0b0b0d | #101013 |
| Surface | #1b1b20 | #1b1b20 |
| Text | #fffefa, 19.5:1 | #faf8f5, 17.9:1 |
| Muted text | #b9b9c1, 10.1:1 (8.8:1 on surface) | #b9b9c1, 9.7:1 |
| Accent | #ffd36a gold, 13.8:1 | #ffca92 peach, 12.8:1 |
| Primary button | #1a1409 on #ffd36a, 12.9:1 | #201811 on #fff2e2, 15.9:1 |
| Danger | #ffada7, 11.0:1 | #ffada7 |

The remote is neutral on purpose: its accent is near-white or near-black, so colour on that screen comes only from service logos. Cinema adds one warm accent for the current tab, ratings, progress and playback actions; every other colour comes from the artwork.

## Composition and spacing
- One column, at most 460px wide, with 20px insets. No grid system and no spacing scale; each component sets its own values.
- The remote is a fixed screen with no page scroll. The most frequent controls sit lowest.
- Cinema is borderless. Groups are separated by space, tone and artwork; the personal theme uses faint hairlines between list sections.
- Posters are the focus: blurred behind the classic feature, full bleed behind personal detail and player screens, fading into the background colour.
- Horizontal rails let the next poster show at the edge so the scroll is obvious without an arrow.
- Round controls for single actions; 12 to 18px corners for keys and fields; 24 to 28px for sheets.
- Targets are 44px or more, with a few recorded exceptions.

## Interaction notes
- One dialog serves every secondary task: a bottom sheet on phones, centred from 600px wide. Cinema is the same dialog at near full height.
- Classic Cinema navigates with a top row of four tabs. Personal Cinema uses a bottom tab bar of four and immersive detail screens with drag gestures, each with a button alternative in the header.
- Motion explains a state change: a press, a sheet arriving, a tab sliding. Presses answer in 65ms and settle in 180ms. With reduced motion, transitions, animations and drag effects are off and the buttons still work.
- Tapping a title previews it. Playing is always a separate, named action.

## What keeps it Switkobo
The remote has no brand colour and no decoration; its character is the dial, the keycaps and where the thumb lands. Cinema gives the screen to the film's own artwork and spends a single warm accent on what is playing and what can be played. Nothing on either surface is borrowed from a streaming service's identity beyond its logo as a label.

## Tokens this direction sets
`--bg`, `--surface`, `--pad`, `--text`, `--muted`, `--accent`, `--on-accent`, `--border`, `--danger`, `--cinema-bg`, and the motion tokens `--motion-quick`, `--motion-enter`, `--motion-exit`, `--ease-settle`, `--ease-leave`, all in `web/public/style.css`.

## For the owner to decide
- Approve this board as the record of the current direction, or supply the references that were used so they can be attributed.
- Whether classic and personal Cinema should share one accent and one title case.
- Whether to add researched references. None were added retrospectively.
