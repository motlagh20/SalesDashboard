// Client-side temporary password generator.
// Uses the Web Crypto CSPRNG (globalThis.crypto.getRandomValues) with
// rejection sampling so every character is uniformly distributed.
// Format matches the previous UI generator: "Tb9#" + 6 random characters.
const TEMP_PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
const TEMP_PASSWORD_PREFIX = "Tb9#";
const TEMP_PASSWORD_RANDOM_LENGTH = 6;

export function generateClientTempPassword(): string {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== "function") {
    throw new Error("Secure random generator (crypto.getRandomValues) is unavailable in this environment.");
  }

  const alphabetLength = TEMP_PASSWORD_ALPHABET.length;
  const maxUnbiased = Math.floor(256 / alphabetLength) * alphabetLength;
  const buffer = new Uint8Array(TEMP_PASSWORD_RANDOM_LENGTH * 2);
  let randomPart = "";

  while (randomPart.length < TEMP_PASSWORD_RANDOM_LENGTH) {
    cryptoObj.getRandomValues(buffer);
    for (let i = 0; i < buffer.length && randomPart.length < TEMP_PASSWORD_RANDOM_LENGTH; i++) {
      if (buffer[i] < maxUnbiased) {
        randomPart += TEMP_PASSWORD_ALPHABET.charAt(buffer[i] % alphabetLength);
      }
    }
  }

  return `${TEMP_PASSWORD_PREFIX}${randomPart}`;
}
