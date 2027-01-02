/**
 * dbReadWorker: background SQLite read thread for DatabaseService (readOps.ts). After `tsc -p tsconfig.electron.json` it sits next to
 * readOps.js; main creates it with `new Worker(.../dbReadWorker.js, { workerData: { nativeBinding } })` (DbReadClient.ts).
 *
 * Imports only Node + better-sqlite3 (the .node path is passed via workerData.nativeBinding), so it runs even when the folder
 * is unpacked from app.asar.
 */
import { parentPort, workerData } from 'worker_threads';
import * as os from 'os';
import { IDLE_CLOSE_MS, ReadConn, createReadOps, foldSqlText } from './readOps';

const port = parentPort;
if (port) {
    const nativeBinding: string | null = workerData && typeof workerData.nativeBinding === 'string' ? workerData.nativeBinding : null;
    const open = (dbPath: string): ReadConn => {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const Database = require('better-sqlite3');
        const options: Record<string, unknown> = { readonly: true, fileMustExist: true, timeout: 15000 };
        if (nativeBinding) options.nativeBinding = nativeBinding;
        const db = new Database(dbPath, options);
        // Adaptive SQLite read-worker budget matching main process so 8 GB machines stay out of swap
        try {
            const totalGb = os.totalmem() / (1024 ** 3);
            const cacheSizePragma = totalGb <= 9 ? -16384 : totalGb <= 18 ? -24576 : -49152;
            const mmapSizePragma = totalGb <= 9 ? 0 : totalGb <= 18 ? 0 : 134217728;
            db.pragma(`cache_size = ${cacheSizePragma}`);
            db.pragma(`mmap_size = ${mmapSizePragma}`);
            db.pragma('temp_store = MEMORY');
        } catch { /* ignore on older sqlite builds */ }
        // Accent-insensitive search (conversation names): the same SQL function as the main connection
        db.function('deplao_fold', { deterministic: true }, foldSqlText);
        // Cache compiled statements per read connection (LRU capped at 100) to avoid reparsing hot queries
        const stmtCache = new Map<string, any>();
        const prepareCached = (sql: string) => {
            let stmt = stmtCache.get(sql);
            if (stmt) {
                stmtCache.delete(sql);
                stmtCache.set(sql, stmt);
                return stmt;
            }
            stmt = db.prepare(sql);
            if (stmtCache.size >= 150) {
                const oldest = stmtCache.keys().next().value;
                if (oldest !== undefined) stmtCache.delete(oldest);
            }
            stmtCache.set(sql, stmt);
            return stmt;
        };
        return {
            all: (sql, params) => prepareCached(sql).all(...params),
            get: (sql, params) => prepareCached(sql).get(...params),
            close: () => { stmtCache.clear(); try { db.close(); } catch { /* closed */ } },
        };
    };
    const ops = createReadOps(open);
    const sweep = setInterval(() => ops.sweep(), IDLE_CLOSE_MS);
    (sweep as any).unref?.();
    port.on('message', (msg: any) => {
        if (!msg || typeof msg.id !== 'number') return;
        if (msg.op === 'closeAll') {
            ops.closeAll();
            // Main waits synchronously (Atomics.wait) before closing / replacing the DB file
            if (msg.flag instanceof SharedArrayBuffer) {
                const flag = new Int32Array(msg.flag);
                Atomics.store(flag, 0, 1);
                Atomics.notify(flag, 0);
            }
            port.postMessage({ id: msg.id, ok: true, result: true });
            return;
        }
        try {
            port.postMessage({ id: msg.id, ok: true, result: ops.run(msg) });
        } catch (err: any) {
            port.postMessage({ id: msg.id, ok: false, error: { message: String(err?.message || err), code: err?.code ? String(err.code) : null } });
        }
    });
    port.on('close', () => ops.closeAll());
}
