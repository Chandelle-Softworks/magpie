# Magpie — Brand & Iconography Guide

**Subtitle:** *Magpie: Ooh, Shiny*  
**Tagline:** *Have shiny things. Look at them.*

## 1. Brand Personality: Nocturnal Naturalist Meets Unrepentant Thief
Magpie pairs the quiet gravitas of a vintage ornithological field guide with the deadpan mischief of a real Eurasian magpie (*Pica pica*) that just lifted a brass skeleton key off a table and has zero regrets.

- **Not cartoon clipart:** realistic proportions, sharp eye catchlight, iridescent wing sheen, stark cream belly.
- **Deadpan, economical copy:** never bubbly, never chatty.
  - Good grab: *"Ooh, shiny."*
  - Saved: *"Stashed."*
  - Empty nest: *"Nothing shiny. Tragic."*
  - Promoted to top tier: *"Mine."*
  - Delete confirmation: *"Throw it out of the nest?"*
  - No glint search match: *"Nothing that glints like that."*
  - Single-sticker share button: *"Fine."*

## 2. Color System

| Token | Hex | Role |
|---|---|---|
| **Midnight Nest** | `#0D1526` | Primary nocturnal canvas; lets metallic & bright cutouts pop like jewels on velvet |
| **Deep Night** | `#080E1B` | Vignette edges, footer chrome, recessed inputs |
| **Corvid Indigo** | `#15223B` | Elevated sheets, nest switcher, cards |
| **Parchment Cream** | `#F5EFE2` | Editorial serif headlines & wordmark |
| **Sticker Cream** | `#F6F1E5` | Die-cut sticker outline, print borders, paint chips, torn font scraps |
| **Glint Gold** | `#F4C430` | Primary shutter/action buttons, viewfinder corner brackets, glint search halos |
| **Tarnished Brass** | `#C89B2B` | Secondary trim, *mine* crown accents |
| **Iridescent Teal** | `#288E87` | Wing/tail feather sheen & subtle nest depth glow |
| **Muted Feather** | `#8D9BB5` | Secondary labels & timestamps |

## 3. Typography
- **Display & Bird Speech:** High-contrast editorial serif (`Fraunces` / `Playfair Display` / `Georgia` fallback) in Parchment Cream.
- **UI & Controls:** Clean geometric sans-serif (`Plus Jakarta Sans` / system UI).
- **Hex & Depth Readouts:** Monospace (`JetBrains Mono` / `ui-monospace`).

## 4. Iconography System
- **Primary icon** — Swoop Blue. A white outline separates the diving magpie from a midnight blue background. Keep the four-point glint below the beak.
- **Web** — `web/icons/icon.svg` matches `brand/magpie-icon.svg`. The PWA includes regular and maskable 192 px and 512 px PNGs. The Apple touch icon uses a solid 180 px square.
- **Android** — `magpie-icon-foreground.svg` keeps the full bird and glint inside the central 66 dp circle of a 108 dp foreground. The launcher supplies the #001640 background and the mask. The APK build renders five densities from both SVGs.
- **Backup icon** — Ring Thief v2 in `brand/backup/`. Keep the rounded and square versions available separately.
- **In-app illustrations** — The perched and animated birds remain independent of the launcher icon.
- **3-Tier Shininess Marks:**
  - `shiny`: single 4-point glint (`✦`)
  - `very shiny`: framed glint badge (`✦✦`)
  - `mine`: golden crown badge (`♛`) — pinned to the top layer forever.
- **Search by Glint:** Conic-gradient rainbow ring icon.
