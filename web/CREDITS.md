# Credits

UI components found through the 21st.dev MCP. Structure and motion are taken from them; colours, fonts and
tokens are this project's own (`app/globals.css`).

## Code retrieved and adapted

| Component | Author | URL | Where it is used |
| --- | --- | --- | --- |
| Tweenly Hero Background (id 39918), MIT | mirukullacode (Manjunath Irukulla) | https://21st.dev/@mirukullacode/components/tweenly-hero-background | `components/fx/hero-background.tsx`: the interactive dot grid behind the home hero. Only the "dots" scene is kept, with pointer repel, click ripple and reduced-motion handling. |
| Glowing Effect (id 1567) | Aceternity (manuarora700) | https://21st.dev/@manuarora700/components/glowing-effect | `components/fx/glowing-effect.tsx`: the border glow that follows the pointer on the hero receipt, findings tiles, stat tiles, verdict cards and the swap card. |

## Used as visual reference only

The free 21st.dev plan allows two code retrievals a day, so the components below were looked at in search
results (thumbnail and description) and the equivalent behaviour was written from scratch in this repository.
No code from them is included.

| Component | Author | URL | What it informed |
| --- | --- | --- | --- |
| Stats Bento (id 25311) | uilayout.contact (UI Layouts) | https://21st.dev/@uilayout.contact/components/stats-bento | Mixed-size stat tiles in the home findings section and the `/hooks` stat strip. |
| bento grid 01 (id 9594) | avanishverma4 | https://21st.dev/@avanishverma4/components/bento-grid-01 | Bento layout with small animated visuals per tile (`components/visuals.tsx`). |
| Spotlight (id 35180) | kevingirelli | https://21st.dev/@kevingirelli/components/spotlight | Pointer spotlight on tiles and leaderboard rows (`[data-spotlight]` in `app/globals.css`, `components/fx/page-motion.tsx`). |
| Animated Tabs (id 24930) | educalvolpz (SmoothUI) | https://21st.dev/@educalvolpz/components/animated-tabs | Sliding pill on the leaderboard filters (`app/hooks/filter-tabs.tsx`). |
| Number Ticker (id 21515) | 21st.dev catalog | https://21st.dev | Count-up on headline figures. The project's existing `components/number-ticker.tsx` (motion) was extended instead of adding `@number-flow/react`. |
