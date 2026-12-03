/**
 * Single HTTPS egress path through CloudTAK itself, no server route needed: every request
 * goes through CloudTAK's own `POST /api/proxy` with the signed-in user's session.
 *
 * The CloudTAK admin must turn on the plugin proxy (`proxy::enabled`) and add the origins
 * in PROXY_ORIGINS to the proxy whitelist (`proxy::whitelist`). CloudTAK's proxy caps a
 * response at 1 MB, times out after 15 s and does not follow redirects.
 */
import { apiFetch } from './host.ts';

/** Origins the plugin reads. The admin whitelists exactly these. */
export const PROXY_ORIGINS = [
    'https://mapdepot.takwerx.org',
    'https://tfr.faa.gov',
    'https://services6.arcgis.com',
    'https://services1.arcgis.com',
    'https://gis.blm.gov',
    'https://apps.fs.usda.gov',
    'https://aviationweather.gov'
] as const;

const ALLOWED = new Set<string>(PROXY_ORIGINS);

export interface ProxyReply {
    status: number;
    headers: Record<string, string>;
    body: unknown;
    encoding?: string;
}

export function hostAllowed(url: string): boolean {
    try {
        return ALLOWED.has(new URL(url).origin);
    } catch {
        return false;
    }
}

/**
 * GET through CloudTAK's proxy, or a form POST when `form` is given (a query too long for a URL).
 * Throws on a non-2xx upstream status, with the status in the message.
 */
export async function proxyGet(url: string, opts: { signal?: AbortSignal; form?: string } = {}): Promise<ProxyReply> {
    if (!hostAllowed(url)) throw new Error(`Origin not allowed: ${url}`);
    let reply: ProxyReply;
    try {
        reply = await apiFetch('/api/proxy', {
            method: 'POST',
            signal: opts.signal,
            timeout: 20_000,
            body: {
                url,
                method: opts.form === undefined ? 'GET' : 'POST',
                ...(opts.form === undefined ? {} : { body: opts.form }),
                headers: {
                    ...(opts.form === undefined ? {} : { 'Content-Type': 'application/x-www-form-urlencoded' }),
                    Accept: 'application/json, application/xml, application/gzip, */*',
                    'User-Agent': 'CloudTAK-AirAware-plugin'
                }
            }
        }) as ProxyReply;
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/Proxy is disabled|No proxy origins|is not allowed/i.test(msg)) {
            throw new Error(`${msg}. A CloudTAK admin must turn on the plugin proxy and whitelist ${new URL(url).origin}`, { cause: err });
        }
        throw err;
    }
    if (reply.status < 200 || reply.status >= 300) throw new Error(`Upstream answered ${reply.status}`);
    return reply;
}

function decodeBase64(b64: string): Uint8Array<ArrayBuffer> {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

function bytesOf(reply: ProxyReply): Uint8Array<ArrayBuffer> {
    if (reply.encoding === 'base64') return decodeBase64(String(reply.body ?? ''));
    const text = typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body ?? null);
    return new TextEncoder().encode(text);
}

async function gunzip(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** JSON from a URL. A 204 or empty body resolves `empty`. */
export async function fetchJson<T = unknown>(url: string, empty?: T, opts: { signal?: AbortSignal; form?: string } = {}): Promise<T> {
    const reply = await proxyGet(url, opts);
    if (reply.status === 204) return empty as T;
    if (reply.encoding !== 'base64' && typeof reply.body !== 'string') return reply.body as T;
    const text = new TextDecoder().decode(bytesOf(reply));
    if (!text.trim()) return empty as T;
    return JSON.parse(text) as T;
}

export async function fetchText(url: string, opts: { signal?: AbortSignal } = {}): Promise<string> {
    const reply = await proxyGet(url, opts);
    if (reply.encoding !== 'base64' && typeof reply.body === 'string') return reply.body;
    return new TextDecoder().decode(bytesOf(reply));
}

/**
 * A gzipped JSON file (the takwerx `.json.gz` packs). The proxy hands these back as base64.
 * If something on the way already inflated it, the bytes are read as plain JSON.
 */
export async function fetchGzipJson<T = unknown>(url: string, opts: { signal?: AbortSignal } = {}): Promise<T> {
    const reply = await proxyGet(url, opts);
    if (reply.encoding !== 'base64' && typeof reply.body !== 'string') return reply.body as T;
    let bytes = bytesOf(reply);
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = await gunzip(bytes);
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

/** True when CloudTAK refused a response for being over its 1 MB proxy limit. */
export function tooLarge(err: unknown): boolean {
    return err instanceof Error && /exceeds the 1MB limit/i.test(err.message);
}
