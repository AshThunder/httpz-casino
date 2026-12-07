import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const coiHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

function readEnvFileInto(filePath: string, target: Record<string, string>) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!target[key] && val) {
      target[key] = val;
    }
  }
}

/**
 * Local Node-only Vite dev middleware mirroring Vercel's `/api/sponsor-gas` endpoint.
 * Secrets stay strictly inside server process memory and are NEVER exposed to client bundles.
 */
function localGasSponsorPlugin(): Plugin {
  return {
    name: 'httpz-local-gas-sponsor',
    configureServer(server) {
      const serverEnv: Record<string, string> = {};
      readEnvFileInto(path.resolve(__dirname, '.env.local'), serverEnv);
      readEnvFileInto(path.resolve(__dirname, '.env'), serverEnv);
      readEnvFileInto(path.resolve(__dirname, '../contracts/.env'), serverEnv);

      for (const [k, v] of Object.entries(serverEnv)) {
        if (!process.env[k] && !k.startsWith('VITE_')) {
          process.env[k] = v;
        }
      }

      server.middlewares.use('/api/sponsor-gas', async (req: IncomingMessage, res: ServerResponse) => {
        try {
          const mod = await server.ssrLoadModule('/api/sponsor-gas.ts');
          const handler = mod.default as (
            request: IncomingMessage & { body?: unknown },
            response: ServerResponse & {
              status?: (code: number) => ServerResponse;
              json?: (data: unknown) => void;
            },
          ) => Promise<void>;

          // Read JSON body for POST
          if (req.method === 'POST') {
            const chunks: Buffer[] = [];
            for await (const chunk of req) {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            }
            const raw = Buffer.concat(chunks).toString('utf8');
            (req as IncomingMessage & { body?: unknown }).body = raw ? JSON.parse(raw) : {};
          }

          const wrappedRes = res as ServerResponse & {
            status: (code: number) => typeof wrappedRes;
            json: (data: unknown) => void;
          };
          wrappedRes.status = (code: number) => {
            res.statusCode = code;
            return wrappedRes;
          };
          wrappedRes.json = (data: unknown) => {
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify(data));
          };

          await handler(req as IncomingMessage & { body?: unknown }, wrappedRes);
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : 'Gas sponsor dev middleware error',
            }),
          );
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localGasSponsorPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  optimizeDeps: {
    exclude: ['@zama-fhe/sdk'],
  },
  server: {
    port: 5175,
    strictPort: false,
    headers: coiHeaders,
  },
  preview: {
    port: 5175,
    headers: coiHeaders,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (
            id.includes('node_modules/react/') ||
            id.includes('node_modules/react-dom/') ||
            id.includes('node_modules/scheduler/')
          ) {
            return 'react-vendor';
          }
          if (
            id.includes('node_modules/viem/') ||
            id.includes('node_modules/ox/') ||
            id.includes('node_modules/@noble/') ||
            id.includes('node_modules/abitype/')
          ) {
            return 'web3-vendor';
          }
        },
      },
    },
  },
});
