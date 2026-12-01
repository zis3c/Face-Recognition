# Design Direction: FaceRecognition

> Reading this as: Instant-launch full-screen real-time facial recognition camera tool with zero landing page and light frosted-glass reactive icon controls, dial ENERGY 1 / RHYTHM 2 / MOTION 1.

## Identity
- **Name**: `FaceRecognition`.
- **Direct Camera Entry (User Direction)**: Zero landing page; opens immediately into the live full-bleed camera viewfinder with a compact floating light-glass 4-icon dock at the bottom (`Options`, `Camera On/Off`, `Record Video`, `Take Photo`).
- **Clear Icon Vocabulary + Instant Tooltips**:
  - Distinct classic DSLR camera silhouette (`Take Photo`) clearly separated from the video camcorder icon (`Camera On/Off`).
  - Zero permanent text clutter; clean hover/focus mini-tooltips (`data-tip`) reveal each button's exact function immediately when hovered or keyboard-focused.
- **Dial**: `ENERGY 1 / RHYTHM 2 / MOTION 1`.

## Palette (R-01, R-21, R-29)
- **Neutral base**: `#07080A` viewfinder canvas.
- **Light-white frosted glass** (strictly <= 2 simultaneous blurred surfaces per R-10): bottom dock + optional matching quick-toggle bar (`linear-gradient(180deg, rgba(255,255,255,0.18), rgba(255,255,255,0.08))`, `backdrop-filter: blur(24px)`).
- **Primary ink**: `#FFFFFF`; active tile highlight `rgba(255, 255, 255, 0.3)` + 4px white indicator dot.
- **Accent**: Sensor green `#22E568` for live CV boxes and live camera icon tint; crimson `#F25564` strictly for recording dot/stop square and camera-off state.
