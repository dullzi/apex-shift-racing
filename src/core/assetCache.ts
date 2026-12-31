const CACHE_NAME = 'neon-apex-assets-v1';

async function openCache(): Promise<Cache | null> {
  if (typeof caches === 'undefined') return null;
  try {
    return await caches.open(CACHE_NAME);
  } catch {
    return null;
  }
}

/**
 * Download a binary asset with real byte-level progress and keep it in the
 * Cache API so later loads (reloads / car or map switches) skip the network.
 * `onProgress` receives a 0..1 fraction derived from Content-Length.
 */
export async function loadCachedBinary(
  url: string,
  onProgress?: (fraction: number) => void,
): Promise<ArrayBuffer> {
  const cache = await openCache();
  if (cache) {
    try {
      const hit = await cache.match(url);
      if (hit) {
        const buffer = await hit.arrayBuffer();
        onProgress?.(1);
        return buffer;
      }
    } catch {
      // Corrupt or evicted entry: fall through to the network.
    }
  }

  const response = await fetch(url);
  if (!response.ok) throw new Error(`Gagal mengunduh ${url} (${response.status})`);
  const length = Number(response.headers.get('content-length')) || 0;
  let buffer: ArrayBuffer;

  if (response.body && length > 0) {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      onProgress?.(Math.min(0.999, received / length));
    }
    const merged = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    buffer = merged.buffer;
  } else {
    buffer = await response.arrayBuffer();
  }
  onProgress?.(1);

  if (cache) {
    // Store a copy under the plain URL so the next load is instant.
    const copy = buffer.slice(0);
    void cache
      .put(url, new Response(copy, { headers: { 'Content-Type': 'model/gltf-binary' } }))
      .catch(() => {});
  }
  return buffer;
}
