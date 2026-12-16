/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: "class",
  content: [
    "./index.html",
    "./es/index.html",
    "./404.html",
    "./marketing.html",
    "./about.html",
    "./es/about.html",
    "./contact.html",
    "./es/contact.html",
    "./privacy.html",
    "./es/privacy.html",
    "./terms.html",
    "./es/terms.html",
    "./leagues/**/*.html",
    "./es/ligas/**/*.html",
    "./guides/**/*.html",
    "./es/guias/**/*.html",
    "./trivia/**/*.html",
    "./es/trivia/**/*.html",
    "./answers/**/*.html",
    "./es/respuestas/**/*.html",
    "./templates/*.html",
    "./scripts/build_content_hubs.py",
    "./scripts/build_trivia_and_answers.py",
    "./scripts/build_geo_surfaces.py",
    "./games/footy-ui.js",
    "./games/footy-lobby.js",
    "./games/footy-i18n.js"
  ],
  theme: {
    extend: {
      colors: {
        background:                  "#0e0e0e",
        surface:                     "#131313",
        "surface-container-low":     "#1c1b1b",
        "surface-container":         "#201f1f",
        "surface-container-high":    "#2a2a2a",
        "surface-container-highest": "#353534",
        "on-background":             "#e5e2e1",
        "on-surface-variant":        "#a3a3a3",
        primary:                     "#efffe3",
        accent:                      "rgba(var(--fa-accent-rgb, 57, 255, 20), <alpha-value>)",
        "primary-container":         "rgba(var(--fa-accent-rgb, 57, 255, 20), <alpha-value>)",
        correct:                     "rgba(var(--fa-correct-rgb, 34, 197, 94), <alpha-value>)",
        error:                       "#ff4d4d",
      },
      fontFamily: {
        headline: ["Anton", "sans-serif"],
        title:    ["Space Grotesk", "sans-serif"],
        body:     ["Archivo Narrow", "sans-serif"],
        mono:     ["Space Grotesk", "monospace"],
      }
    }
  },
  plugins: [
    require("@tailwindcss/forms"),
    require("@tailwindcss/container-queries"),
  ],
};
