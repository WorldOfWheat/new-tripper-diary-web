import sodium from 'libsodium-wrappers-sumo';
import { ready, fromBase64 } from './utils';

/**
 * A 256-word list for encoding verification fingerprints.
 * Each word is distinct, easy to spell, and hard to confuse with others.
 * BIP-39 inspired, but limited to 256 entries so 1 byte → 1 word.
 */
export const WORD_LIST: string[] = [
    'abandon', 'ability', 'able', 'about', 'absorb', 'abstract', 'accuse', 'achieve',
    'acid', 'acquire', 'adapt', 'advise', 'affair', 'afford', 'afraid', 'agency',
    'agree', 'alarm', 'album', 'alien', 'always', 'amount', 'animal', 'annual',
    'apart', 'appeal', 'apple', 'arena', 'arise', 'armor', 'arrive', 'artist',
    'aspect', 'assert', 'assume', 'atmosphere', 'atom', 'attack', 'auction', 'audit',
    'author', 'avenue', 'award', 'balance', 'balloon', 'banner', 'barely', 'barrel',
    'basket', 'battle', 'beacon', 'beauty', 'become', 'before', 'behave', 'behind',
    'believe', 'belong', 'bench', 'beside', 'bicycle', 'bizarre', 'blanket', 'blend',
    'bless', 'blossom', 'blueprint', 'board', 'bonus', 'bother', 'bounce', 'bracket',
    'branch', 'breach', 'breeze', 'bridge', 'brief', 'brilliant', 'brittle', 'bronze',
    'bubble', 'bucket', 'budget', 'bullet', 'bundle', 'burden', 'butter', 'cabin',
    'camera', 'campaign', 'candle', 'canvas', 'canyon', 'cargo', 'castle', 'casual',
    'catalog', 'caution', 'ceiling', 'center', 'chaos', 'charger', 'cherish', 'chicken',
    'circle', 'civil', 'clarify', 'classic', 'clause', 'cleanse', 'climate', 'clinic',
    'cluster', 'coastal', 'coding', 'college', 'colony', 'column', 'comet', 'comfort',
    'common', 'compete', 'compute', 'concept', 'concern', 'conquer', 'consent', 'contain',
    'contest', 'context', 'convert', 'copper', 'corner', 'cosmic', 'cotton', 'county',
    'couple', 'course', 'cousin', 'cradle', 'cramp', 'create', 'credit', 'crisis',
    'crystal', 'cucumber', 'culture', 'custom', 'cycle', 'damage', 'dance', 'debris',
    'decade', 'decimal', 'declare', 'decline', 'decoy', 'default', 'defend', 'define',
    'degree', 'delay', 'deliver', 'demand', 'denial', 'density', 'deposit', 'desert',
    'design', 'desire', 'destroy', 'detail', 'detect', 'device', 'devote', 'diamond',
    'differ', 'dinner', 'direct', 'disease', 'display', 'dispute', 'distant', 'diverse',
    'divide', 'dolphin', 'domain', 'donate', 'doubt', 'draft', 'dragon', 'drama',
    'dream', 'drift', 'dune', 'during', 'duty', 'dwell', 'dynamic', 'eager',
    'eagle', 'economy', 'edition', 'educate', 'effect', 'effort', 'elbow', 'elder',
    'elegant', 'element', 'elephant', 'embrace', 'emerge', 'emotion', 'empire', 'enable',
    'endure', 'energy', 'engage', 'engine', 'enrich', 'ensure', 'entire', 'entity',
    'entropy', 'envelope', 'episode', 'equal', 'equip', 'erosion', 'escape', 'essence',
    'estate', 'eternal', 'ethics', 'evolve', 'exact', 'examine', 'example', 'exchange',
    'exclude', 'execute', 'exempt', 'exert', 'exhibit', 'expand', 'expert', 'exploit',
    'explore', 'express', 'extend', 'extract', 'extreme', 'eyebrow', 'fabric', 'facet',
    'factor', 'fade', 'faint', 'faith', 'false', 'fancy', 'fashion', 'fatal',
    'fault', 'feather', 'feature', 'federal', 'feedback', 'festival', 'fiction', 'fierce',
    'filter', 'firm', 'fiscal', 'flavor', 'fleece', 'flexible', 'flight', 'flip',
    'float', 'flood', 'flour', 'fluent', 'fluid', 'focus', 'folklore', 'forbid',
    'foreign', 'forest', 'forever', 'formula', 'fortune', 'forward', 'founder', 'fractal',
    'fragile', 'framework', 'freedom', 'french', 'frequent', 'friction', 'fringe', 'frozen',
    'fuel', 'fulfill', 'function', 'future', 'galaxy', 'gallery', 'gamble', 'garage',
    'garden', 'garlic', 'gather', 'gazelle', 'gemini', 'general', 'genius', 'genome',
    'genuine', 'gesture', 'giant', 'ginger', 'glacier', 'glance', 'glider', 'glimpse',
    'global', 'glory', 'glove', 'glow', 'golden', 'govern', 'grace', 'gradual',
    'grain', 'grand', 'gravity', 'growth', 'guard', 'guiding', 'guilty', 'guitar',
];

/**
 * Computes 6 verification words from two identity public keys and a shared secret.
 *
 * Both parties compute the same value:
 *   hash = SHA256(mySigningPk || theirSigningPk || sharedSecret)
 *   6 bytes from the hash → 6 words from a 256-word list
 *
 * If the server tampered with the identity keys, the words will NOT match.
 *
 * @param mySigningPublicKeyB64  Our Ed25519 signing public key (base64)
 * @param theirSigningPublicKeyB64 Their Ed25519 signing public key (base64)
 * @param sharedSecret  The derived shared secret (Uint8Array, 32 bytes)
 * @returns 6 words as a string array
 */
export async function computeVerificationWords(
    mySigningPublicKeyB64: string,
    theirSigningPublicKeyB64: string,
    sharedSecret: Uint8Array,
): Promise<string[]> {
    await ready();

    const myPk = fromBase64(mySigningPublicKeyB64);
    const theirPk = fromBase64(theirSigningPublicKeyB64);

    // Sort deterministically so both sides get the same input regardless of who is "sender"
    // We compare public keys to ensure consistent ordering (lexicographic bytes)
    const input = new Uint8Array(32 + 32 + 32);
    const myFirst = compareBytes(myPk, theirPk) <= 0;
    if (myFirst) {
        input.set(myPk, 0);
        input.set(theirPk, 32);
    } else {
        input.set(theirPk, 0);
        input.set(myPk, 32);
    }
    input.set(sharedSecret, 64);

    // SHA-256 hash
    const hash = sodium.crypto_generichash(32, input, null);

    // Take first 6 bytes → 6 words
    const words: string[] = [];
    for (let i = 0; i < 6; i++) {
        const byteValue = hash[i]; // 0–255
        words.push(WORD_LIST[byteValue]);
    }

    return words;
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i++) {
        if (a[i] < b[i]) return -1;
        if (a[i] > b[i]) return 1;
    }
    return a.length - b.length;
}