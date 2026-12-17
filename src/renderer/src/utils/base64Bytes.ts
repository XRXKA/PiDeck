/**
 * base64 → 字节。大文件走显式循环，避免 `Uint8Array.from(binary, fn)` 的逐元素回调开销。
 * 主进程 `files.readBase64` 返回的是裸 base64（不带 data: 前缀）。
 */
export function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
	const binary = atob(base64);
	const buffer = new ArrayBuffer(binary.length);
	const bytes = new Uint8Array(buffer);
	for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

/** 字节数组转裸 base64（分块转换，避免大文件展开参数触发栈溢出）。 */
export function bytesToBase64(bytes: Uint8Array): string {
	const CHUNK = 0x8000;
	let binary = "";
	for (let i = 0; i < bytes.length; i += CHUNK) {
		binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + CHUNK, bytes.length)));
	}
	return btoa(binary);
}
