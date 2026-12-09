/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'media',
  theme: {
    extend: {
      colors: {
        brand: {
          ink:    '#1C186F', // primary indigo/violet — headings, nav, primary buttons
          ink2:   '#141152', // darker ink for hover/active states
          paper:  '#F6F5FB', // light lavender page background
          accent: '#F67228', // orange — CTAs (Sign Up), highlights, price tags
          card:   '#FFFFFF', // card surfaces on top of paper
          line:   '#E3E1F2', // hairline borders on paper background
        },
      },
      fontFamily: {
        sans: ['"Source Sans 3"', 'system-ui', 'sans-serif'],
        heading: ['Archivo', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'monospace'],
      },
    },
  },
  plugins: [],
}
