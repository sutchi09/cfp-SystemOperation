import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    cors: true,
    allowedHosts: true,
    // 🔥 Cloudflare Tunnel の外部ホストを許可
    //allowedHosts: [
    //  "*.trycloudflare.com"
    //],
  },
})
