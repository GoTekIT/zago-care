/**
 * Compatible loader for Zalo's live `libzproto` WebAssembly module used by Mobile Sync v2.
 *
 * Why this exists:
 *   zca-js 2.4.0's `dist/cjs/sync/zproto.cjs` fails when Zalo ships a newer wasm-bindgen build
 *   that imports `wbg.__wbindgen_error_new` (or other standard wasm-bindgen helpers).
 *   This module provides a drop-in `loadZProtoCompat` with full `wbg.__wbindgen_error_new`
 *   support and patches zca-js's cached `sync/zproto.cjs` export so BOTH `syncV2Stream`
 *   and `api.syncMessages()` work seamlessly across Windows & macOS builds.
 */
import * as crypto from 'crypto';
import * as path from 'path';
import Logger from '../../../utils/Logger';

const ZALO_WEB_URL = 'https://chat.zalo.me/';

const REQUIRED_EXPORTS = [
    'memory',
    '__wbindgen_add_to_stack_pointer',
    '__wbindgen_export_0',
    '__wbindgen_export_1',
    '__wbindgen_export_2',
    '__wbindgen_export_3',
    'zprotoEd25519GenerateKeyPair',
    'zprotoed25519keypair_publicKey',
    'zprotoed25519keypair_privateKey',
    '__wbg_zprotoed25519keypair_free',
    'zprotoSync2DecryptMetadata',
    'zprotosyncmetadatadecrypted_sessionId',
    'zprotosyncmetadatadecrypted_plaintext',
    'zprotosyncmetadatadecrypted_senderIdentity',
    'zprotosyncmetadatadecrypted_sessionRecord',
    '__wbg_zprotosyncmetadatadecrypted_free',
    'zprotoSync2DecryptMessage',
    'zprotosyncmessagedecrypted_sessionId',
    'zprotosyncmessagedecrypted_plaintext',
    '__wbg_zprotosyncmessagedecrypted_free',
];

export interface ZProtoInstance {
    generateKeyPair(): { publicKey: Uint8Array; privateKey: Uint8Array };
    decryptMetadata(
        ciphertext: Uint8Array,
        identityKey: { publicKey: Uint8Array; privateKey: Uint8Array },
        ephemeralPrivateKey: Uint8Array,
    ): {
        sessionId: Uint8Array;
        plaintext: Uint8Array;
        senderIdentity: Uint8Array;
        sessionRecord: Uint8Array;
    };
    decryptMessage(
        ciphertext: Uint8Array,
        sessionRecord: Uint8Array,
    ): {
        sessionId: Uint8Array;
        plaintext: Uint8Array;
    };
}

export function instantiateZProtoWasm(bytes: Uint8Array): ZProtoInstance {
    let wasm: any;
    let lastPanic = '';

    // JS object table shared with wasm-bindgen
    const heap: any[] = new Array(128).fill(undefined);
    heap.push(undefined, null, true, false);
    let heapNext = heap.length;

    const getObject = (idx: number) => heap[idx];
    const addHeapObject = (obj: any): number => {
        if (heapNext === heap.length) heap.push(heap.length + 1);
        const idx = heapNext;
        heapNext = heap[idx];
        heap[idx] = obj;
        return idx;
    };
    const takeObject = (idx: number) => {
        const obj = getObject(idx);
        if (idx >= 132) {
            heap[idx] = heapNext;
            heapNext = idx;
        }
        return obj;
    };

    const textDecoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });
    const textEncoder = new TextEncoder();
    const memU8 = () => new Uint8Array(wasm.memory.buffer);
    const memView = () => new DataView(wasm.memory.buffer);
    const getString = (ptr: number, len: number) =>
        textDecoder.decode(memU8().subarray(ptr >>> 0, (ptr >>> 0) + len));

    // Dynamically resolve wasm-bindgen allocator/exception exports by parameter count (arity),
    // because newer wasm-bindgen builds (like Zalo's latest libzproto) reorder __wbindgen_export_0..3:
    //   arity 1 = exn_store(idx), arity 2 = malloc(size, align), arity 3 = free(ptr, size, align), arity 4 = realloc
    let exnStoreFn: (idx: number) => void;
    let mallocFn: (size: number, align: number) => number;
    let freeFn: (ptr: number, size: number, align: number) => void;

    let lastLength = 0;
    const passBytes = (data: Uint8Array): number => {
        const ptr = mallocFn(data.length, 1) >>> 0;
        memU8().set(data, ptr);
        lastLength = data.length;
        return ptr;
    };
    const passString = (value: string): number => passBytes(textEncoder.encode(value));

    const handleError = (fn: () => any) => {
        try {
            return fn();
        } catch (error) {
            exnStoreFn(addHeapObject(error));
            return undefined;
        }
    };

    const exact: Record<string, (...args: any[]) => any> = {
        __wbg_new_405e22f390576ce2: () => addHeapObject({}),
        __wbg_new_78feb108b6472713: () => addHeapObject([]),
        __wbg_new_8a6f238a6ece86ea: () => addHeapObject(new Error()),
        __wbg_new_a12002a7f91c75be: (a: number) => addHeapObject(new Uint8Array(getObject(a))),
        __wbg_call_672a4d21634d4a24: (a: number, b: number) =>
            handleError(() => addHeapObject(Reflect.apply(getObject(a), getObject(b), []))),
        __wbg_call_7cccdd69e0791ae2: (a: number, b: number, c: number) =>
            handleError(() => addHeapObject(Reflect.apply(getObject(a), getObject(b), [getObject(c)]))),
        __wbg_set_3f1d0b984ed272ed: (a: number, b: number, c: number) => {
            getObject(a)[takeObject(b)] = takeObject(c);
        },
        __wbg_set_65595bdd868b3009: (a: number, b: number, c: number) => {
            getObject(a).set(getObject(b), c >>> 0);
        },
    };

    const byName: Record<string, (...args: any[]) => any> = {
        __wbg_apply: (a: number, b: number, c: number) =>
            handleError(() => addHeapObject(Reflect.apply(getObject(a), getObject(b), getObject(c)))),
        __wbg_buffer: (a: number) => addHeapObject(getObject(a).buffer),
        __wbg_crypto: (a: number) => addHeapObject(getObject(a).crypto),
        __wbg_msCrypto: (a: number) => addHeapObject(getObject(a).msCrypto),
        __wbg_error: (ptr: number, len: number) => {
            try {
                lastPanic = getString(ptr, len);
            } finally {
                freeFn(ptr, len, 1);
            }
        },
        __wbg_getRandomValues: (a: number, b: number) =>
            handleError(() => {
                getObject(a).getRandomValues(getObject(b));
            }),
        __wbg_randomFillSync: (a: number, b: number) =>
            handleError(() => {
                getObject(a).randomFillSync(takeObject(b));
            }),
        __wbg_newnoargs: (ptr: number, len: number) => addHeapObject(new Function(getString(ptr, len))),
        __wbg_newwithbyteoffsetandlength: (a: number, b: number, c: number) =>
            addHeapObject(new Uint8Array(getObject(a), b >>> 0, c >>> 0)),
        __wbg_newwithlength: (a: number) => addHeapObject(new Uint8Array(a >>> 0)),
        __wbg_node: (a: number) => addHeapObject(getObject(a).node),
        __wbg_process: (a: number) => addHeapObject(getObject(a).process),
        __wbg_versions: (a: number) => addHeapObject(getObject(a).versions),
        __wbg_push: (a: number, b: number) => getObject(a).push(getObject(b)),
        __wbg_require: () => handleError(() => addHeapObject(() => crypto)),
        __wbg_stack: (ret: number, a: number) => {
            const ptr = passString(String(getObject(a).stack));
            memView().setInt32(ret + 4, lastLength, true);
            memView().setInt32(ret + 0, ptr, true);
        },
        __wbg_static_accessor_GLOBAL: () => (typeof global === 'undefined' ? 0 : addHeapObject(global)),
        __wbg_static_accessor_GLOBAL_THIS: () => addHeapObject(globalThis),
        __wbg_static_accessor_SELF: () => 0,
        __wbg_static_accessor_WINDOW: () => 0,
        __wbg_subarray: (a: number, b: number, c: number) =>
            addHeapObject(getObject(a).subarray(b >>> 0, c >>> 0)),
        // Newer wasm-bindgen helper imported by Zalo's updated libzproto WASM:
        __wbindgen_error_new: (ptr: number, len: number) => addHeapObject(new Error(getString(ptr, len))),
        __wbindgen_is_function: (a: number) => typeof getObject(a) === 'function',
        __wbindgen_is_object: (a: number) => typeof getObject(a) === 'object' && getObject(a) !== null,
        __wbindgen_is_string: (a: number) => typeof getObject(a) === 'string',
        __wbindgen_is_undefined: (a: number) => getObject(a) === undefined,
        __wbindgen_is_null: (a: number) => getObject(a) === null,
        __wbindgen_is_bigint: (a: number) => typeof getObject(a) === 'bigint',
        __wbindgen_boolean_get: (a: number) => {
            const v = getObject(a);
            return typeof v === 'boolean' ? (v ? 1 : 0) : 2;
        },
        __wbindgen_memory: () => addHeapObject(wasm.memory),
        __wbindgen_number_new: (a: number) => addHeapObject(a),
        __wbindgen_object_clone_ref: (a: number) => addHeapObject(getObject(a)),
        __wbindgen_object_drop_ref: (a: number) => {
            takeObject(a);
        },
        __wbindgen_string_new: (ptr: number, len: number) => addHeapObject(getString(ptr, len)),
        __wbindgen_string_get: (ret: number, a: number) => {
            const obj = getObject(a);
            if (typeof obj !== 'string') {
                memView().setInt32(ret + 4, 0, true);
                memView().setInt32(ret + 0, 0, true);
                return;
            }
            const ptr = passString(obj);
            memView().setInt32(ret + 4, lastLength, true);
            memView().setInt32(ret + 0, ptr, true);
        },
        __wbindgen_debug_string: (ret: number, a: number) => {
            const ptr = passString(String(getObject(a)));
            memView().setInt32(ret + 4, lastLength, true);
            memView().setInt32(ret + 0, ptr, true);
        },
        __wbindgen_throw: (ptr: number, len: number) => {
            throw new Error(getString(ptr, len));
        },
    };

    const WA = (globalThis as any).WebAssembly;
    if (!WA) throw new Error('libzproto: WebAssembly runtime is not available');
    const module = new WA.Module(bytes);
    const imports: Record<string, Record<string, any>> = {};
    for (const entry of WA.Module.imports(module)) {
        if (entry.kind !== 'function') {
            throw new Error(`libzproto unexpected import ${entry.module}.${entry.name}`);
        }
        const stripped = entry.name.replace(/_[0-9a-f]{16}$/, '');
        const impl = exact[entry.name] ?? byName[entry.name] ?? byName[stripped];
        if (!impl) {
            throw new Error(`libzproto unknown import ${entry.module}.${entry.name}`);
        }
        if (!imports[entry.module]) imports[entry.module] = {};
        imports[entry.module][entry.name] = impl;
    }

    wasm = new WA.Instance(module, imports).exports;
    for (const name of REQUIRED_EXPORTS) {
        if (!(name in wasm)) {
            throw new Error(`libzproto missing export ${name}`);
        }
    }

    // Bind exn_store (arity 1), malloc (arity 2), free (arity 3) dynamically
    const exportFns = [wasm.__wbindgen_export_0, wasm.__wbindgen_export_1, wasm.__wbindgen_export_2, wasm.__wbindgen_export_3]
        .filter((f): f is (...args: any[]) => any => typeof f === 'function');
    exnStoreFn = exportFns.find((f) => f.length === 1) || wasm.__wbindgen_export_0;
    mallocFn = exportFns.find((f) => f.length === 2) || wasm.__wbindgen_export_2;
    freeFn = exportFns.find((f) => f.length === 3) || wasm.__wbindgen_export_1;

    const callForPointer = (fn: (retPtr: number) => void): number => {
        const retPtr = wasm.__wbindgen_add_to_stack_pointer(-16);
        try {
            try {
                fn(retPtr);
            } catch (error: any) {
                const detail = lastPanic || (error instanceof Error ? error.message : String(error));
                lastPanic = '';
                throw new Error(`libzproto crashed: ${detail}`);
            }
            const view = memView();
            const value = view.getInt32(retPtr + 0, true);
            const error = view.getInt32(retPtr + 4, true);
            const isError = view.getInt32(retPtr + 8, true);
            if (isError) {
                const thrown = takeObject(error);
                const detail = thrown instanceof Error
                    ? thrown.message
                    : (typeof thrown === 'object' && thrown !== null ? JSON.stringify(thrown) : String(thrown));
                throw new Error(`libzproto error: ${detail}`);
            }
            return value >>> 0;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    };

    const readBytes = (getter: string, ptr: number): Uint8Array => takeObject(wasm[getter](ptr)).slice();

    return {
        generateKeyPair() {
            const ptr = callForPointer((ret) => wasm.zprotoEd25519GenerateKeyPair(ret));
            try {
                return {
                    publicKey: readBytes('zprotoed25519keypair_publicKey', ptr),
                    privateKey: readBytes('zprotoed25519keypair_privateKey', ptr),
                };
            } finally {
                wasm.__wbg_zprotoed25519keypair_free(ptr, 0);
            }
        },
        decryptMetadata(ciphertext, identityKey, ephemeralPrivateKey) {
            const ptr = callForPointer((ret) => {
                const p0 = passBytes(ciphertext);
                const l0 = lastLength;
                const p1 = passBytes(identityKey.publicKey);
                const l1 = lastLength;
                const p2 = passBytes(identityKey.privateKey);
                const l2 = lastLength;
                const p3 = passBytes(ephemeralPrivateKey);
                const l3 = lastLength;
                if (wasm.zprotoSync2DecryptMetadata.length >= 13) {
                    wasm.zprotoSync2DecryptMetadata(ret, p0, l0, p1, l1, p2, l2, p3, l3, 0, 0, 0, 0);
                } else {
                    wasm.zprotoSync2DecryptMetadata(ret, p0, l0, p1, l1, p2, l2, p3, l3, 0, 0);
                }
            });
            try {
                return {
                    sessionId: readBytes('zprotosyncmetadatadecrypted_sessionId', ptr),
                    plaintext: readBytes('zprotosyncmetadatadecrypted_plaintext', ptr),
                    senderIdentity: readBytes('zprotosyncmetadatadecrypted_senderIdentity', ptr),
                    sessionRecord: readBytes('zprotosyncmetadatadecrypted_sessionRecord', ptr),
                };
            } finally {
                wasm.__wbg_zprotosyncmetadatadecrypted_free(ptr, 0);
            }
        },
        decryptMessage(ciphertext, sessionRecord) {
            const ptr = callForPointer((ret) => {
                const p0 = passBytes(ciphertext);
                const l0 = lastLength;
                const p1 = passBytes(sessionRecord);
                const l1 = lastLength;
                wasm.zprotoSync2DecryptMessage(ret, p0, l0, p1, l1);
            });
            try {
                return {
                    sessionId: readBytes('zprotosyncmessagedecrypted_sessionId', ptr),
                    plaintext: readBytes('zprotosyncmessagedecrypted_plaintext', ptr),
                };
            } finally {
                wasm.__wbg_zprotosyncmessagedecrypted_free(ptr, 0);
            }
        },
    };
}

async function fetchBufferWithFallback(ctx: any, url: string, headers: Record<string, string>): Promise<Response> {
    // Prefer zca-js utils.request if available so proxy/cookie settings match, else native fetch
    try {
        const zcaEntry = require.resolve('zca-js');
        const utils = require(path.join(path.dirname(zcaEntry), 'utils.cjs'));
        if (typeof utils?.request === 'function' && ctx) {
            const res = await utils.request(ctx, url, { method: 'GET', headers });
            if (res?.ok) return res;
        }
    } catch {}
    const res = await fetch(url, { method: 'GET', headers });
    if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status} ${res.statusText}`);
    return res;
}

async function findWasmUrl(ctx: any): Promise<string> {
    const html = await (
        await fetchBufferWithFallback(ctx, ZALO_WEB_URL, {
            accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        })
    ).text();
    const workerName = html.match(/sync-v2-worker\.[0-9a-f]+\.js/)?.[0];
    if (!workerName) throw new Error('libzproto: cannot find sync-v2-worker script on chat.zalo.me');
    const worker = await (
        await fetchBufferWithFallback(ctx, new URL(workerName, ZALO_WEB_URL).href, {
            accept: '*/*',
            'sec-fetch-dest': 'script',
            'sec-fetch-mode': 'no-cors',
            'sec-fetch-site': 'same-origin',
        })
    ).text();
    const wasmPath = worker.match(/libs\/libzproto_wasm_bg\.[0-9a-f]+\.wasm/)?.[0];
    if (!wasmPath) throw new Error('libzproto: cannot find libzproto_wasm_bg.wasm in sync worker');
    return new URL(wasmPath, ZALO_WEB_URL).href;
}

let cached: ZProtoInstance | null = null;
let pending: Promise<ZProtoInstance> | null = null;

export async function loadZProtoCompat(ctx: any): Promise<ZProtoInstance> {
    if (cached) return cached;
    if (pending) return pending;
    pending = (async () => {
        const url = await findWasmUrl(ctx);
        const bytes = new Uint8Array(await (await fetchBufferWithFallback(ctx, url, { accept: '*/*' })).arrayBuffer());
        cached = instantiateZProtoWasm(bytes);
        Logger.log(`[MobileSync] ✅ Loaded compatible libzproto WASM from ${url}`);
        return cached;
    })();
    try {
        return await pending;
    } finally {
        pending = null;
    }
}

let patched = false;
/**
 * Patch zca-js's cached `sync/zproto.cjs` module export at runtime so `api.syncMessages()`
 * also uses `loadZProtoCompat` (supports `wbg.__wbindgen_error_new`).
 */
export function patchZcaZProtoLoader(): void {
    if (patched) return;
    patched = true;
    try {
        const zcaEntry = require.resolve('zca-js');
        const zprotoPath = path.join(path.dirname(zcaEntry), 'sync', 'zproto.cjs');
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const zprotoMod = require(zprotoPath);
        if (zprotoMod && typeof zprotoMod === 'object') {
            zprotoMod.loadZProto = loadZProtoCompat;
            Logger.log('[MobileSync] Patched zca-js sync/zproto.cjs with wbg.__wbindgen_error_new compatible loader');
        }
    } catch (err: any) {
        Logger.warn(`[MobileSync] patchZcaZProtoLoader skipped: ${err?.message || err}`);
    }
}
