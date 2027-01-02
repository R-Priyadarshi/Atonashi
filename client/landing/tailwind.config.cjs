/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.jsx'],
  theme: {
    extend: {
      // Served by the site itself (client/fonts.css). Short on purpose: each name a device does not
      // have costs a lookup for every run of text.
      fontFamily: { mono: ['"IBM Plex Mono"', 'ui-monospace', 'monospace'] }
    }
  }
};
