import { createServer, type Server } from "http";
import { AddressInfo } from "net";

type RouteHandler = (url: string, body: string) => { status: number; headers: Record<string, string>; body: string };

export class FakeHttpServer {
  private server: Server | null = null;
  private port: number | null = null;
  private routes: Map<string, RouteHandler> = new Map();
  private requestLog: Array<{ method: string; url: string; headers: Record<string, string>; body: string }> = [];
  private networkError: boolean = false;
  private delayMs: number = 0;

  async start(): Promise<number> {
    return new Promise((resolve, reject) => {
      this.server = createServer((req, res) => {
        const url = req.url ?? "/";
        let body = "";
        req.on("data", (chunk) => {
          body += chunk;
        });
        req.on("end", () => {
          this.requestLog.push({
            method: req.method ?? "GET",
            url,
            headers: req.headers as unknown as Record<string, string>,
            body,
          });

          if (this.networkError) {
            res.destroy();
            return;
          }

          if (this.delayMs > 0) {
            setTimeout(() => this.handleRequest(req, res, url, body), this.delayMs);
          } else {
            this.handleRequest(req, res, url, body);
          }
        });
      });

      this.server.listen(0, () => {
        const addr = this.server!.address() as AddressInfo;
        this.port = addr.port;
        resolve(this.port);
      });

      this.server.on("error", reject);
    });
  }

  async stop(): Promise<void> {
    if (this.server) {
      return new Promise((resolve) => {
        this.server!.close(() => resolve());
      });
    }
  }

  get url(): string {
    return `http://localhost:${this.port}`;
  }

  get requests() {
    return [...this.requestLog];
  }

  clearRequests(): void {
    this.requestLog = [];
  }

  setNetworkError(enabled: boolean): void {
    this.networkError = enabled;
  }

  setDelay(ms: number): void {
    this.delayMs = ms;
  }

  get(path: string, handler: RouteHandler): void {
    this.routes.set(`GET ${path}`, handler);
  }

  put(path: string, handler: RouteHandler): void {
    this.routes.set(`PUT ${path}`, handler);
  }

  post(path: string, handler: RouteHandler): void {
    this.routes.set(`POST ${path}`, handler);
  }

  patch(path: string, handler: RouteHandler): void {
    this.routes.set(`PATCH ${path}`, handler);
  }

  delete(path: string, handler: RouteHandler): void {
    this.routes.set(`DELETE ${path}`, handler);
  }

  private handleRequest(req: any, res: any, url: string, body: string): void {
    const method = req.method ?? "GET";
    // Match on pathname only, ignoring query string
    const urlObj = new URL(url, `http://localhost:${this.port}`);
    const pathname = urlObj.pathname;
    const key = `${method} ${pathname}`;
    const handler = this.routes.get(key);

    if (!handler) {
      res.statusCode = 404;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: "Not found" }));
      return;
    }

    const result = handler(url, body);
    res.statusCode = result.status;
    for (const [k, v] of Object.entries(result.headers)) {
      res.setHeader(k, v);
    }
    res.end(result.body);
  }
}
