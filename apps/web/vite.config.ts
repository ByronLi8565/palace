import { defineConfig } from "vite"

const api = process.env["PALACE_API"] ?? "http://localhost:1337"

export default defineConfig({
  server: {
    proxy: {
      "/api": api,
      "/media": api,
      "/mcp": api
    }
  },
  build: { target: "es2023" }
})
