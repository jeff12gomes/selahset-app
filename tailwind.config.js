/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        background: 'var(--page)',
        card: 'var(--surface)',
        foreground: 'var(--ink)',
        primary: 'var(--accent)',
        accent: 'var(--accent)',
      },
    },
    fontFamily: {
      sans: ['Roboto Condensed', 'sans-serif'],
      serif: ['Roboto Condensed', 'sans-serif'],
    },
  },
  plugins: [],
};
