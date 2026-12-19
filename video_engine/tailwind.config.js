/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        pitchNeon: '#39FF14',
        neonGreen: '#39FF14',
        pitchBlack: '#0E0E0E',
        stadiumDark: '#0E0E0E',
        deepCharcoal: '#131313',
        textCrisp: '#E5E2E1',
        mutedSlate: '#A3A3A3',
        glassBg: 'rgba(19, 19, 19, 0.85)',
        glassBorder: 'rgba(229, 226, 225, 0.14)',
        goldAccent: '#FFD700',
      },
      fontFamily: {
        headline: ['Anton', 'sans-serif'],
        title: ['Space Grotesk', 'sans-serif'],
        body: ['Archivo Narrow', 'sans-serif'],
        sans: ['Space Grotesk', 'Archivo Narrow', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
