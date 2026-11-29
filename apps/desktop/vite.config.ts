import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

const envDir = fileURLToPath(new URL("../../", import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, envDir, ["DEV_API_TARGET", "LOCAL_API_BASE_URL", "VITE_API_BASE_URL"]);
  const selection = env.DEV_API_TARGET ?? "local";
  if (selection !== "local" && selection !== "production")
    throw new Error("DEV_API_TARGET은 local 또는 production이어야 합니다.");
  const target =
    selection === "production"
      ? env.VITE_API_BASE_URL
      : (env.LOCAL_API_BASE_URL ?? "http://127.0.0.1:18081");
  if (!target) throw new Error("선택한 API 주소를 .env에 입력해 주세요.");

  return {
    // All shipped assets are imports. Exclude the former generated public/ocr cache.
    publicDir: false,
    envDir,
    plugins: [react(), tailwindcss()],
    resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
    clearScreen: false,
    server: {
      host: "127.0.0.1",
      port: 1420,
      strictPort: true,
      watch: { ignored: ["**/src-tauri/**"] },
      proxy: {
        "/api": {
          target,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api/, ""),
        },
      },
    },
    build: { target: "es2022" },
  };
});
