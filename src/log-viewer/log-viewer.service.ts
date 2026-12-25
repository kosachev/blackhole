import { createReadStream, type PathLike, readFileSync, type Stats, unwatchFile, watchFile } from "node:fs";
import { resolve } from "node:path";

import type { SSEStreamingApi } from "hono/streaming";

export class LogViewerService {
  async tail(stream: SSEStreamingApi, file?: string, preload = true): Promise<void> {
    if (!file) {
      const d = new Date();
      file = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}.log`;
    }
    const fullPath = resolve(process.cwd(), `./logs/${file}`);

    if (preload) {
      const content = readFileSync(fullPath, { encoding: "utf8" });
      for (const line of content.split("\n")) {
        if (line.trim() !== "") {
          await stream.writeSSE({ data: line });
        }
      }
    }

    const listener = async (curr: Stats, prev: Stats) => {
      if (curr.size <= prev.size) return;
      const chunk = await this.readNBytes(fullPath, prev.size, curr.size);
      for (const line of chunk.trim().split("\n")) {
        if (line.trim() !== "") {
          await stream.writeSSE({ data: line }).catch(() => undefined);
        }
      }
    };

    const keepalive = setInterval(() => {
      void stream.write(": keepalive\n\n").catch(() => undefined);
    }, 15_000);

    watchFile(fullPath, listener);
    await new Promise<void>((resolveAbort) => {
      stream.onAbort(() => {
        clearInterval(keepalive);
        unwatchFile(fullPath, listener);
        resolveAbort();
      });
    });
  }

  private async readNBytes(
    path: PathLike,
    start: number,
    end: number,
    encoding: BufferEncoding = "utf8",
  ): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of createReadStream(path, { start, end })) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString(encoding);
  }
}
