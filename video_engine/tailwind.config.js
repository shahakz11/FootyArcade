/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        neonGreen: '#39FF14',
        stadiumDark: '#0B0E14',
        glassBg: 'rgba(18, 24, 38, 0.72)',
        glassBorder: 'rgba(255, 255, 255, 0.15)',
        goldAccent: '#FFD700',
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          'Segoe UI',
          'Roboto',
          'Helvetica Neue',
          'Arial',
          'sans-serif',
        ],
      },
    },
  },
  plugins: [],
};
