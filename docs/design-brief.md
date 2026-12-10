# Kratos Gym app: design brief

Who: the gym owner (and front desk), on a phone between sessions, sometimes on a laptop.
Job: see who needs to renew, message them, take the payment. Fast, one hand.

## Point of view

A gym scoreboard. The one loud element is the day counter on each to-collect row: a big condensed
number (days left, or days overdue) in the status colour, like a timer on the wall. Everything else is
quiet: dark surfaces, plain sentence-case labels, one red for actions.

## Tokens

| Token | Value | Role |
|---|---|---|
| `--bg` | `#121212` | page (iron) |
| `--card` | `#1e1e1e` | cards, rows |
| `--raise` | `#262626` | inputs, secondary buttons |
| `--ink` | `#f2f2f2` | text (chalk) |
| `--muted` | `#a8a8a8` | secondary text (7:1 on card) |
| `--accent` | `#D7263D` | primary buttons, active tab, header rule (white text 5.0:1) |
| `--accent-dark` | `#A61B2E` | hover / pressed; red text on light surfaces (7.4:1) |
| `--accent-text` | `#FF6B7D` | red text and links on dark (6.8:1) |
| `--ok` / `--up` / `--due` | `#5fd394` / `#f2c45a` / `#ff8a7a` | active / expiring / expired |

Accent values come from `env/*.js` `theme` at startup.

## Type

- Display and numerals: system condensed stack (`Bahnschrift`, `Roboto Condensed`, `Arial Narrow`),
  tabular figures. Web fonts are out: the production CSP is `default-src 'self'`.
- Body: `Segoe UI`, system-ui.
- Scale: 13 / 14 / 16 (body) / 19 / 24 / 32 (stat numerals) / 40 (day counter).
- Labels are sentence case, body face, a step smaller. No tracked capitals.

## Layout

App shell: header wordmark, tabs (bottom pill bar on phones), left-aligned content capped at 1000px.

```
To collect
[ Expiring 3 ][ Today 1 ][ Expired 2 ][ Received ₹ ]   <- stat strip, condensed numerals
[ Send reminders (6) ]  Renewals due ₹6,000
Expiring in 3 days (3)
| 1      Divya Nair                 [Remind] [Take payment] |
| day    Monthly, ₹1,000                                     |
| left   Paid until 31 Jan 2026                              |
```

## Components

Rows (day counter, name, plan, paid-until, actions), stat tiles, chips (Active / Expires soon /
Expired / New), dialogs (member, plan, payment with paid-until preview box, reminder queue).

## Motion

Answers to actions only: dialog opens with a short scale-and-fade (180ms, ease-out), buttons press to
0.97, tab pill keeps its existing slide. All of it off under `prefers-reduced-motion`.
