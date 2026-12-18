<img src="assets/look/banner.svg" alt="look, core level">

[Tare](../../README.md) › [docs](../README.md) › core › look · [next: feedback →](feedback.md)

**Optional looks for the desktop and mobile apps: Balance, Meniscus and Thermal draw the context against the 300k line and the cache behind the chat. The default is the app's own look.**

| Level | Default | Option | Command |
|---|---|---|---|
| **core** | on at core and above, and set to the app's own look | `look`: `auto` · `on` · `off`, and `lookTheme`: `none` · `balance` · `meniscus` · `thermal` | `/tare theme` |

## What you see

| Surface | What it shows |
|---|---|
| The one-time ask | After install, one row of the band, below the alarms and above the gauge, until you answer: `Tare has looks: Balance · Meniscus · Thermal · Keep the app's look` |
| Look pane | `/tare theme` on the desktop and mobile apps: a card per look and one for the app's own, each with **Try**, then **Keep** or **Back**; a line says what a try would replace when another plugin's look stands |
| Backdrop | The look's scene behind the whole window: the context level against the 300k line, and the cache warm, cooling or cold. The number is also in its `alt` text |
| Gauge colours | The band's gauge takes the look's palette in the app's light or dark mode; the level stays ink, and red is the line and what is past it |
| Sound | Off in the app's own look. Each look hums a quiet ambience while the cache is warm and falls silent when it is cold, with its own cues for a send, a tool call and a finished turn |
| Message style | A look may restyle the person's message bubble (Balance an engraved plaque, Meniscus a specimen label, Thermal a heat edge) |

Swapping moves no number and no button: the status entry, the gauge, the prices and the actions are the same in every look. A look never changes what an alarm row says or offers.

## What it saves

Nothing, and it claims nothing: it changes how Tare draws, not what a call costs. It is there so the figures that save money, the 300k line and the cache clock, are in the corner of your eye.

## Turn it on

It comes with Tare; there is nothing separate to install. The core level includes it, set to `none`: Tare's surfaces draw plainly in whatever look your Claude Code already has, and Tare asks once after install whether you want one of its own. It never sets a look by itself, and never over another plugin's look unless you pick one.

Pick a look with `/tare theme`, or set `lookTheme` under tare in `/config`. `look` itself (`auto`, `on`, `off`) only switches the feature.

## Commands

| Command | Does |
|---|---|
| `/tare theme` | Opens the Look pane (a terminal prints the list and how to set one) |
| `/tare theme <balance\|meniscus\|thermal\|none>` | Sets the look directly, in every surface |
| `/tare theme demo <warm\|cooling\|cold\|over>` | Draws the current look in a forced state (warm, the cache in its last minutes, cold, or past the line) until `/tare theme demo off` |

<details><summary><b>Settings</b></summary>

Under tare in `/config`; the rows show while look is on.

| Option | Default | What it does |
|---|---|---|
| `look` | `auto` | `auto` follows the level (on at core and above); `on` and `off` win over it |
| `lookTheme` | `none` | The look: `none` (the app's own), `balance`, `meniscus` or `thermal`. **Keep** in the pane writes it |

</details>

<details><summary><b>How it works</b></summary>

- **One look at a time, one set.** Tare sets its look once at the session's start, and again only when the sound or the colours must change (the cache warm to cooling to cold), at most once a minute, and only while Tare's look is the one showing. The level and the cache's minutes reach the backdrop by redraw, not by a new look.
- **Never over another plugin's look.** The feature watches every set and clear to know who owns the standing look. The pane warns that **Try** replaces the other plugin's look (`/reload-plugins` brings it back); **Back** returns to the look you kept, and Tare clears a look only when it owns it.
- **Keep** writes the option, which reloads the plugin, after mirroring the choice into the plugin's store with its time. Other live sessions follow it within 30 seconds.
- **The state a look draws from** is the main thread's context (to within 5k), the 300k line, whether it is past it, and the cache's warmth with its minutes to cold. It comes from usage-meter's figures; with usage-meter off the look draws a calm state: nothing used, cache warm.
- **Each scene** is one vector image under 55,000 characters, with percentage geometry so the level is never cropped, slow motion (periods of 20 seconds or more), and a finished still frame under reduced motion. The terminal and editors draw no backdrop.
- **Who reads the look.** The band's gauge, the Meter's hour map and the Sessions pane's rows draw their Svg with the look's palette in both modes; the rest of Tare's trees use the app's own theme keys, which a look re-colours by itself.

</details>

<details><summary><b>Limits</b></summary>

- Only the desktop and mobile apps draw a look. In a terminal, `/tare theme` lists the looks and sets the option; nothing is drawn until you open the app.
- A backdrop is drawn by the app, and Tare cannot read the app's own light or dark mode: each scene carries both, and the app picks. Whether the app sizes every scene to the whole window, and whether it spans the sidebar, has not been checked by eye yet: `/tare check` and `/tare theme demo` bring each state up for that check.
- While another plugin's look stands, Tare leaves it alone until you press **Try** or **Keep**; the Look pane says what that would replace.
- A look is a colour and a mood, not a measure: a backdrop shows the context to within 5k, and the exact figure is always in the band's words.

</details>

---
<sub>← <a href="sessions.md">sessions</a> &nbsp;·&nbsp; <b>core</b>: <a href="usage-meter.md">usage-meter</a> · <a href="lean-gate.md">lean-gate</a> · <a href="tiering-guard.md">tiering-guard</a> · <a href="sessions.md">sessions</a> · <b>look</b> · <a href="feedback.md">feedback</a> &nbsp;·&nbsp; <a href="feedback.md">feedback</a> →<br>Part of <a href="../../README.md">Tare</a> · <a href="../README.md">all docs</a></sub>
