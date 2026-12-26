import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { generateClientTempPassword } from "../src/utils/tempPassword";

const ALLOWED_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";

describe("Client temporary password generator (CSPRNG)", () => {
  it("keeps the Tb9# + 6 character format and uses only allowed characters", () => {
    for (let i = 0; i < 200; i++) {
      const pwd = generateClientTempPassword();
      assert.match(pwd, /^Tb9#[A-Za-z2-9]{6}$/);
      for (const ch of pwd.slice(4)) {
        assert.ok(ALLOWED_ALPHABET.includes(ch), `Unexpected character ${ch} in ${pwd}`);
      }
    }
  });

  it("produces distinct passwords across many calls", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      seen.add(generateClientTempPassword());
    }
    assert.equal(seen.size, 2000);
  });
});
