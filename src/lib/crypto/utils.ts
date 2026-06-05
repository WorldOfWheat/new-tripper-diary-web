import sodium from 'libsodium-wrappers-sumo';

// 確保在使用 sodium 的功能前呼叫此函式
export const ready = async () => {
  await sodium.ready;
};

// Base64 編碼，使用 libsodium 的工具避免中文字元問題
export const toBase64 = (data: Uint8Array | string): string => {
  const bytes = typeof data === 'string' ? sodium.from_string(data) : data;
  return sodium.to_base64(bytes, sodium.base64_variants.ORIGINAL);
};

// Base64 解碼
export const fromBase64 = (b64: string): Uint8Array => {
  return sodium.from_base64(b64, sodium.base64_variants.ORIGINAL);
};

// String 轉 Uint8Array
export const fromString = (str: string): Uint8Array => {
  return sodium.from_string(str);
};

// Uint8Array 轉 String
export const toString = (bytes: Uint8Array): string => {
  return sodium.to_string(bytes);
};
