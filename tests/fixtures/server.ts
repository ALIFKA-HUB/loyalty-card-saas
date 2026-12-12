import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

export interface TestServer {
  url: string;
  stop: () => Promise<void>;
}

async function waitForServer(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.status < 500) {
        return;
      }
    } catch {
      // Server belum siap menerima koneksi.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Server uji tidak merespons di ${url} dalam ${timeoutMs} ms`);
}

export async function startTestServer(port = Number(process.env.TEST_SERVER_PORT ?? 3101)): Promise<TestServer> {
  const url = `http://127.0.0.1:${port}`;
  const nextBin = require.resolve("next/dist/bin/next");
  const child: ChildProcess = spawn(
    process.execPath,
    [nextBin, "dev", "-p", String(port)],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PORT: String(port),
        NEXT_PUBLIC_APP_URL: url,
      },
      stdio: "pipe",
    },
  );

  await waitForServer(url, 60_000);

  return {
    url,
    stop: async () => {
      if (child.killed || child.exitCode !== null) {
        return;
      }
      child.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        child.once("exit", () => resolve());
        setTimeout(() => {
          if (child.exitCode === null) {
            child.kill("SIGKILL");
          }
          resolve();
        }, 5_000);
      });
    },
  };
}
