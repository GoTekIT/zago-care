/**
 * Safe IPC send helper for Electron BrowserWindow / WebContents.
 *
 * When a renderer frame is reloading, crashed, disposed, or shutting down,
 * `webContents.send()` inside Electron can log `Error sending from webFrameMain`
 * via `console.error` instead of throwing. Guarding every send prevents
 * disposed-frame warnings and breaks recursion paths with Logger's console hook.
 */
export function isWebContentsReady(wc: any): boolean {
    if (!wc) return false;
    try {
        if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) return false;
        if (typeof wc.isCrashed === 'function' && wc.isCrashed()) return false;
        const mainFrame = wc.mainFrame;
        if (mainFrame) {
            if (typeof mainFrame.isDestroyed === 'function' && mainFrame.isDestroyed()) return false;
            if (mainFrame.detached === true) return false;
        }
        return typeof wc.send === 'function';
    } catch {
        return false;
    }
}

export function safeSend(win: any, channel: string, ...args: any[]): boolean {
    if (!win) return false;
    try {
        if (typeof win.isDestroyed === 'function' && win.isDestroyed()) return false;
        const wc = win.webContents;
        if (!isWebContentsReady(wc)) return false;
        wc.send(channel, ...args);
        return true;
    } catch {
        return false;
    }
}
