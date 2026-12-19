let kernel;
export const accelerator = { backend: 'js', batches: 0 };
export async function installKernel(bytes) {
    const { instance } = await WebAssembly.instantiate(bytes, {});
    const { memory, terrain } = instance.exports;
    if (!(memory instanceof WebAssembly.Memory) || typeof terrain !== 'function')
        return;
    kernel = instance.exports;
    accelerator.backend = 'wasm';
}
export function fillTerrain(x, z, stride, offset, width, height, rough, grit) {
    if (!kernel || width < 1 || height < 1 || width > 512 || height > 512)
        return false;
    const addr = kernel.terrain(x, z, width, height);
    if (!addr)
        return false;
    const n = width * height;
    const view = new Uint8Array(kernel.memory.buffer, addr, n * 2);
    for (let j = 0; j < height; j++) {
        const k = j * width;
        rough.set(view.subarray(k, k + width), offset);
        grit.set(view.subarray(n + k, n + k + width), offset);
        offset += stride;
    }
    accelerator.batches++;
    return true;
}
if (typeof window !== 'undefined' && typeof WebAssembly !== 'undefined' &&
    !new URLSearchParams(location.search).has('noWasm')) {
    // Loading never blocks the first frame. The fallback produces the same bytes.
    fetch('./src/framework/terrain.wasm').then(async (response) => {
        if (response.ok)
            await installKernel(await response.arrayBuffer());
    }).catch(() => { });
}
