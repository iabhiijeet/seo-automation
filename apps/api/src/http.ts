const SECRET_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "x-woocommerce-consumer-key",
  "x-woocommerce-consumer-secret",
]);

function redactHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    out[key] = SECRET_HEADERS.has(key.toLowerCase()) ? "[REDACTED]" : value;
  }
  return out;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Request timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export interface HttpRequestInput {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
  ok: boolean;
}

export async function httpRequest(input: HttpRequestInput): Promise<HttpResponse> {
  const { url, method = "GET", headers = {}, body, timeoutMs = 10000 } = input;

  const init: RequestInit = { method, headers };

  if (body !== undefined && method !== "GET" && method !== "HEAD") {
    init.headers = { "Content-Type": "application/json", ...headers };
    init.body = JSON.stringify(body);
  }

  console.log(
    `[http] ${method} ${url} headers=${JSON.stringify(redactHeaders(headers))} body=${
      body ? JSON.stringify(redactHeaders(body as Record<string, string>)) : ""
    }`
  );

  const response = await withTimeout(fetch(url, init), timeoutMs);

  const responseHeaders: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    responseHeaders[key] = value;
  });

  const responseBody = await response.text();

  console.log(
    `[http] ${method} ${url} -> ${response.status} headers=${JSON.stringify(redactHeaders(responseHeaders))} body=${responseBody.slice(0, 500)}${
      responseBody.length > 500 ? "..." : ""
    }`
  );

  return {
    status: response.status,
    headers: responseHeaders,
    body: responseBody,
    ok: response.ok,
  };
}
