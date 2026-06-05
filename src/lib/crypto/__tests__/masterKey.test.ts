import { describe, expect, it } from 'vitest';
import { deriveMasterKey, setupMasterKey, signChallenge, verifyChallengeSignature } from '../masterKey';
import { toBase64, ready } from '../utils';
import sodium from 'libsodium-wrappers-sumo';

describe('Crypto: masterKey', () => {
  it('should derive the same master key with the same password and params', async () => {
    await ready();
    const password = 'my-super-secret-password';
    
    // Setup
    const setupResult = await setupMasterKey(password);
    expect(setupResult.masterKey.length).toBe(32);
    expect(setupResult.kdfParams.salt_b64).toBeTruthy();
    
    // Derive again with same params
    const { masterKey: derivedAgain } = await deriveMasterKey(password, setupResult.kdfParams);
    
    expect(toBase64(setupResult.masterKey)).toBe(toBase64(derivedAgain));
  });

  it('should generate different keys for different passwords', async () => {
    const setupResult1 = await setupMasterKey('password-1');
    const { masterKey: derived2 } = await deriveMasterKey('password-2', setupResult1.kdfParams); // same salt
    
    expect(toBase64(setupResult1.masterKey)).not.toBe(toBase64(derived2));
  });

  it('should successfully sign and verify a challenge', async () => {
    await ready();
    const password = 'test-password';
    const { masterKey, verifier_b64 } = await setupMasterKey(password);
    
    const challenge = toBase64(sodium.randombytes_buf(32));
    const signature = await signChallenge(masterKey, challenge);
    
    const isValid = await verifyChallengeSignature(challenge, signature, verifier_b64);
    expect(isValid).toBe(true);
  });

  it('should fail to verify with a wrong challenge', async () => {
    await ready();
    const password = 'test-password';
    const { masterKey, verifier_b64 } = await setupMasterKey(password);
    
    const challenge1 = toBase64(sodium.randombytes_buf(32));
    const challenge2 = toBase64(sodium.randombytes_buf(32));
    
    const signature = await signChallenge(masterKey, challenge1);
    
    // Verifying signature of challenge1 against challenge2 should fail
    const isValid = await verifyChallengeSignature(challenge2, signature, verifier_b64);
    expect(isValid).toBe(false);
  });
});
