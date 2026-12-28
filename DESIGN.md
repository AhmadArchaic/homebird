# Homebird download page: design notes

Theme "Homebird Evergreen" (made with theme-factory's custom-theme step, from the app's own palette):

| Token | Day | Night | Use |
|---|---|---|---|
| ground | #FBFCFB | #0E2421 | page background |
| plinth | #E9EFEC | #143430 | the panel the app window sits on |
| ink | #102A27 | #E8F1EE | headings and body text |
| soft / faint | #52665F / #5C706A | #A9C1BA / #8EA9A1 | secondary text (all at least 4.5:1) |
| rule | #DCE4E0 | #24463F | hairlines between ideas |
| green | #1E6B57 | #7FD1B9 | the one action colour |
| warn | #8A5A0E | #E9A23B | blocked entries in the log |

Type: Inter only (self-hosted, SIL OFL). Headings weight 500, tracking -0.025em to -0.04em.

Rules: one left edge; hairline rules instead of cards; one motion moment (the hero rises once, the owl lands);
the app window is the version 1.0 interface, driven by `demo/demo.js`, with a pause button, paused when off screen,
and a still final frame under reduced motion. No eyebrows, no captions under pictures, no metric tiles.
