# Play on TV design

## Context
The iPhone sits in the viewer’s hand while the Samsung is the main screen. Keep the controller calm in a dim room. Use the real poster as the visual focus. Give a viewer who already picked a movie a direct route back to playback.

## Visual decisions
Use near-black #0c0c0e for the canvas, #1c1c20 for controls, #fffefa for primary text, and #b9b8bf for supporting text. Reserve #ffd36a for the current tab, ratings, progress and playback actions. Use locally hosted DM Sans for controls and body text, with 16px search inputs. Reserve Barlow Condensed SemiBold for uppercase film and series titles. Use the cinema SVG collection for Play on TV controls. Keep touch targets at least 44px. Use a borderless layout throughout Play on TV. Separate groups through space and changes in tone. Let the poster color fade into the background. Reserve outlines for keyboard focus.

Keep the poster uncropped in a two-column feature. Use its color behind the text with a dark overlay. Let the next poster peek into view on horizontally scrolling rows. Provide a film icon when art is missing. At narrow widths, retain the picker names for assistive technology.

## Behavior
Tapping a title previews it. A separate play button resumes a saved entry at its checkpoint. Offer a server change in the context of the failed title. Selecting a local file is reversible until Play on TV. Keep private file names out of history and logs. Keep the transfer cancellable while sending and show only available controls on the player.

Lead with the title. Keep metadata below it and use whitespace to separate details. Avoid eyebrow labels and dot separators throughout Play on TV.

## Review
Check 320px and 390px phone widths, touch gestures, keyboard selection, reduced motion, no history, long titles, paused playback, unavailable streams and cancelled transfers. Keep test videos silent.