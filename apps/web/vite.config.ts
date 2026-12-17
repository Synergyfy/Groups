import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const workspaceRoot = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, workspaceRoot, "");
  const webPort = Number(env.WEB_PORT || 4088);
  const apiPort = Number(env.API_PORT || 4089);
  const apiTarget = env.API_TARGET || `http://localhost:${apiPort}`;

  const previewAllowedOrigins = (
    env.DASHBOARD_ACCESS_PREVIEW_ALLOWED_ORIGINS ||
    env.CORS_ORIGIN ||
    ""
  )
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  const frameAncestors = ["'self'", ...previewAllowedOrigins].join(" ");

  const previewCspPlugin = {
    name: "dashboard-access-preview-csp",
    configureServer(server: {
      middlewares: {
        use: (
          handler: (
            req: { url?: string },
            res: { setHeader: (name: string, value: string) => void },
            next: () => void,
          ) => void,
        ) => void;
      };
    }) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.startsWith("/preview/dashboard-access")) {
          res.setHeader(
            "Content-Security-Policy",
            `frame-ancestors ${frameAncestors}`,
          );
        }
        next();
      });
    },
    configurePreviewServer(server: {
      middlewares: {
        use: (
          handler: (
            req: { url?: string },
            res: { setHeader: (name: string, value: string) => void },
            next: () => void,
          ) => void,
        ) => void;
      };
    }) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.startsWith("/preview/dashboard-access")) {
          res.setHeader(
            "Content-Security-Policy",
            `frame-ancestors ${frameAncestors}`,
          );
        }
        next();
      });
    },
  };

  const accountManagerBaseUrl = (
    env.VITE_CENTRAL_HUB_URL ||
    env.MCOM_FRONTEND_URL ||
    ""
  ).replace(/\/+$/, "");

  return {
    envDir: workspaceRoot,
    define: {
      __ACCOUNT_MANAGER_BASE_URL__: JSON.stringify(accountManagerBaseUrl),
      __ACCOUNT_MANAGER_URL__: JSON.stringify(
        `${accountManagerBaseUrl}/dashboard/account-manager`,
      ),
    },
    plugins: [react(), tailwindcss(), previewCspPlugin],
    server: {
      port: webPort,
      strictPort: true,
      proxy: {
        "/api": {
          target: apiTarget,
          changeOrigin: true,
        },
      },
    },
    preview: {
      port: webPort,
      strictPort: true,
    },
  };
});
