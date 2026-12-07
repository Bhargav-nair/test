import type { IncomingMessage, ServerResponse } from 'node:http';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

interface GeminiProxyBody {
  model?: string;
  systemInstruction?: unknown;
  contents?: unknown;
  generationConfig?: unknown;
  stream?: boolean;
}

function readJsonBody(req: IncomingMessage): Promise<GeminiProxyBody> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? (JSON.parse(raw) as GeminiProxyBody) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

async function fetchGeminiWithEndpointFallback(
  apiKey: string,
  model: string,
  stream: boolean,
  payload: Record<string, unknown>,
): Promise<Response> {
  const cleanModel = model.replace(/[^a-zA-Z0-9._-]/g, '') || 'gemini-3.5-flash-lite';
  const candidateModels =
    cleanModel === 'gemini-3.5-flash-lite'
      ? [cleanModel]
      : [cleanModel, 'gemini-3.5-flash-lite'];
  const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';

  let lastResponse: Response | null = null;
  let lastNetworkError: unknown = null;
  for (const m of candidateModels) {
    const safeModel = encodeURIComponent(m);
    const glUrl = `https://generativelanguage.googleapis.com/v1beta/models/${safeModel}:${action}`;
    const vertexUrl = `https://aiplatform.googleapis.com/v1/publishers/google/models/${safeModel}:${action}`;
    const endpoints = apiKey.startsWith('AQ.') ? [vertexUrl, glUrl] : [glUrl, vertexUrl];
    for (const url of endpoints) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify(payload),
        });
        if (res.ok) return res;
        lastResponse = res;
        if (res.status !== 401 && res.status !== 403 && res.status !== 404) {
          return res;
        }
      } catch (err) {
        lastNetworkError = err;
      }
    }
  }
  if (lastResponse) return lastResponse;
  const errObj = lastNetworkError as { message?: string; cause?: { code?: string; message?: string } } | null;
  const detail = [errObj?.message, errObj?.cause?.code, errObj?.cause?.message].filter(Boolean).join(' · ');
  throw new Error(detail || 'Unable to reach Gemini API from local server');
}

function createGeminiMiddleware(envKey: string, defaultModel: string) {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const urlPath = (req.url ?? '').split('?')[0];
    if (urlPath === '/api/gemini/status' && req.method === 'GET') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          configured: envKey.length > 0,
          defaultModel,
        }),
      );
      return;
    }

    if (urlPath === '/api/gemini/chat' && req.method === 'POST') {
      try {
        const headerKey = req.headers['x-client-gemini-key'];
        const clientKey = typeof headerKey === 'string' ? headerKey.trim() : '';
        const apiKey = envKey || clientKey;
        if (!apiKey) {
          res.statusCode = 401;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Gemini API key is not configured.' }));
          return;
        }

        const body = await readJsonBody(req);
        const model = body.model || defaultModel;
        const stream = Boolean(body.stream);
        const upstreamPayload: Record<string, unknown> = {
          contents: body.contents ?? [],
          ...(body.systemInstruction ? { systemInstruction: body.systemInstruction } : {}),
          ...(body.generationConfig ? { generationConfig: body.generationConfig } : {}),
        };

        const upstream = await fetchGeminiWithEndpointFallback(apiKey, model, stream, upstreamPayload);
        if (!upstream.ok) {
          const errText = await upstream.text();
          res.statusCode = upstream.status;
          res.setHeader('Content-Type', 'application/json');
          res.end(errText || JSON.stringify({ error: `Gemini upstream error ${upstream.status}` }));
          return;
        }

        if (stream && upstream.body) {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          const reader = upstream.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            res.write(Buffer.from(value));
          }
          res.end();
          return;
        }

        const jsonText = await upstream.text();
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(jsonText);
        return;
      } catch (err) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            error: err instanceof Error ? err.message : 'Gemini proxy failed',
          }),
        );
        return;
      }
    }

    next();
  };
}

function geminiProxyPlugin(): Plugin {
  const env = loadEnv('development', process.cwd(), '');
  const apiKey = (env.GEMINI_API_KEY ?? process.env.GEMINI_API_KEY ?? '').trim();
  const defaultModel = (env.GEMINI_MODEL ?? process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite').trim();
  const middleware = createGeminiMiddleware(apiKey, defaultModel);

  return {
    name: 'bodyverse-gemini-proxy',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig({
  plugins: [react(), geminiProxyPlugin()],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'zustand', 'zod'],
          three: ['three'],
        },
      },
    },
  },
});
