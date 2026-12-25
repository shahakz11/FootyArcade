## Summary

<!-- Describe what changed and why. Link related issues or tickets if applicable. -->

## UI Verification Rubric

Complete this checklist for every pull request that modifies templates, stylesheets, shared UI components, or public routes:

- [ ] **Before-and-after visual proof**: Attach before-and-after screenshots at `390x844` (mobile) and `1280x800` (desktop), or a short video recording for animations and multi-step flows, and link the CI `visual-rubric-screenshots` artifact.
- [ ] **Zero horizontal overflow**: Confirm zero horizontal scrollbar or clipped controls at `320x568` and `390x844` on both EN and ES routes.
- [ ] **Above-the-fold readiness**: Confirm lobby shows primary game cards above `844px` and game routes render the primary input or action button fully inside `y <= 844px` after modal dismissal.
- [ ] **Touch target ergonomics**: Confirm all above-the-fold buttons, links, filter chips, and inputs meet `>= 44x44px` on mobile without overlapping hitboxes.
- [ ] **Editorial design compliance**: Confirm colors, surfaces, and typography match `.stitch/DESIGN_EDITORIAL.md` (`#F8FAFC` background, `#FFFFFF` surface, `#0F172A` ink, `#059669` primary, `Barlow Condensed` display, `Plus Jakarta Sans` body) with zero `#39ff14` or `#00ff87` neon leaks.
- [ ] **Bilingual parity**: Confirm English (`/`, `/games/*.html`) and Spanish (`/es/`, `/es/games/*.html`) layouts preserve identical hierarchy and text wrapping without clipping.

## Testing

- [ ] Ran `python3 scripts/run_unittest.py --fail-on-skip tests/test_visual_rubric_and_density.py` (for UI/layout changes)
- [ ] Ran relevant unit, JS, and CI parity checks locally
