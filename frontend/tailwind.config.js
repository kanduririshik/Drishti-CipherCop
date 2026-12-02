/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        sentinel: {
          navy: "#10243A",
          "navy-secondary": "#173653",
          blue: "#1E5AA8",
          bg: "#F3F6FA",
          surface: "#FFFFFF",
          border: "#DCE3EB",
          text: "#1D2939",
          muted: "#667085",
          success: "#16845B",
          warning: "#D99A23",
          critical: "#C83D45",
        },
      },
      fontFamily: {
        sans: [
          "Inter",
          "Segoe UI",
          "system-ui",
          "-apple-system",
          "BlinkMacSystemFont",
          "sans-serif",
        ],
        mono: ["JetBrains Mono", "Consolas", "monospace"],
      },
    },
  },
  plugins: [],
};
